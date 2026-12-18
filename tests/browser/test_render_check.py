"""Browser-gate, arrival, layout, and layer integration tests."""

import itertools
import json
import re
import threading
from contextlib import contextmanager
from urllib.parse import urlsplit

import pytest
import tinycss2
from in_page import aims, thread_counts
from interact_support import (
    BUNDLED_PACKAGE_ROOTS,
    COMMAND_HUB_PACKAGE,
    STATED_TIMEOUT,
    add_test_widget,
    element_declaration,
    running_http_server,
    write_handover,
)
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect
from render_cases_interaction import (
    CHANGE_SHAPES_PAGE,
    live_url,
    panel_comment,
)
from render_cases_layout import (
    CODE_CONTROL_PAGE,
    CODE_FAULT_PAGE,
    CUSTOM_WIDGET_PAGE,
    HIDDEN_SCROLLERS,
    RESIZE_LOOP_EVENT,
    WIDE_TABLE_PAGE,
    arrival_findings,
    serious_axe_violations,
)
from render_cases_navigation import (
    CODE_PAGE,
    call_diff,
    call_node,
)
from render_cases_widgets import (
    FAN_OUT,
)
from render_harness import (
    EXAMPLE_PACKAGES,
    LONG_PAGE,
    TOKEN,
    _traffic,
    _until,
    at_rest,
    compare_with,
    confirming_resize_notices,
    consume_browser_errors,
    leaf_page,
    left_alone,
    live_counts,
    open_page,
    pane_scroll_behavior,
    panel_control,
    plant_quiet_word,
    primed,
    reader_state,
    reported_browser_errors,
    resized,
    root_overflow,
    scroll_followers,
    scroll_settled,
    scroll_writes,
    stamp_page,
    state_changes,
    still_page,
    take_browser_errors,
    wait_for_revision,
    wide_width,
)

from browser.threads import open_panel_thread
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import service as service_model
from leaf.base.findings import Finding
from leaf.pages import hosting as hosting_model
from leaf.pages.render_check import readings as render_check_readings
from leaf.pages.render_check import scheme as render_check_scheme
from leaf.pages.render_check import version as render_check_model
from leaf.pages.render_check.widget_quality import own_tags
from leaf.records import page_data as page_data_model
from leaf.serving import http as http_model
from leaf.source import layer as layer_model
from leaf.source import render_probes as render_probes_model
from leaf.source.registry.contract import is_element_name
from leaf.source.registry.validation import incoming_registry
from leaf.source.render_probes import (
    SERVED_TIMEOUT_MS,
    asked_again,
    one_frame,
    rendered,
    wait_until_ready,
)
from leaf_dev.browser import devtools
from leaf_dev.example_data import authored_sources, named_source, seed_log
from leaf_dev.page_fixtures import read_event_lines

pytestmark = pytest.mark.shifts_unsurveyed

# The deadline of a wait these tests expect to expire, on a page held or refused on
# purpose: long enough for the page to reach the stall on a busy runner, and well short
# of the suite's hang bound, which would hold each of them for 30 s.
EXPECTED_STALL_MS = 5_000

BOUNDED_WORKSPACE_PAGE = leaf_page(
    "bounded workspace gate",
    """
  <header><h1>Queue</h1></header>
  <div id="gate-split">
    <lf-pane id="gate-list" label="Items"><div><p>First</p><div style="height:900px"></div><p>Last</p></div></lf-pane>
    <lf-pane id="gate-detail" label="Detail"><div><p>Subject</p><div style="height:900px"></div><button>Finish</button></div></lf-pane>
  </div>
  <footer>End of queue</footer>
""",
    head="<style>#gate-split { display: grid; grid-template-columns: 1fr 1fr; "
    "}</style>",
    layout="workspace",
)


def test_preview_controls_report_layout_shift_across_states(browser, serve):
    """Advice names each `<form method="dialog">`, authored `button[aria-pressed]` bar,
    or tuning-host control bar (`<aside>`, `<lf-playground-preset>`, split radio cards,
    or stage toggles inside a tuning host) whose controls shift its bar, resize the
    pressed control in either direction, move sibling candidate radios, or move sibling
    controls or stage blocks inside a tuning host (including replaced `[id]` rows, blocks
    inside the bar's own wrapper, blocks that both resize and translate, and controls
    rebuilt with `replaceChildren()`), reports the moved axis in its guidance, permits
    downward growth below previews in ordinary sections (`browser/AGENTS.md`, "Controls
    stay where the user aims") and scroll-anchored growth, skips controls inside
    `<dialog>`, `visibility: hidden` panels, ordinary submission `<form>`s, and unrelated
    registered widget views, and stays quiet for CSS Grid-stacked states and fixed-height
    playground stages."""
    findings = []
    widget_clicked = []
    posted_events = []
    subscribe_clicked = []
    hidden_clicked = []
    widget_source = """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';

const ToggleWidget = Html.component({
  name: 'ToggleWidget',
  props: Schema.Struct(widgetProps),
  model: Schema.Boolean,
  message: Schema.TaggedStruct('Flip', {}),
}).make({
  init: () => false,
  update: {
    Flip: ($) => {
      window.__widgetToggleClicked = true;
      return $.set(!$.model);
    },
  },
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div.children(
      h.button
        .attr('type', 'button')
        .attr('id', 'widget-view-toggle')
        .attr('aria-pressed', String(h.model))
        .on('click', { _tag: 'Flip' })
        .children(h.model ? 'On' : 'Widget view toggle'),
    ))),
});

export default defineWidget('lf-widget-toggle', ToggleWidget);
"""

    def check_page(page, registry):
        def record_post(request):
            if request.method == "POST" and request.url.endswith("/api/event"):
                payload = request.post_data_json or {}
                posted_events.append((payload.get("widget"), payload.get("verb")))

        page.on("request", record_post)
        findings.extend(
            render_check_readings.preview_shift_advice(page, registry=registry)
        )
        widget_clicked.append(
            page.evaluate("() => Boolean(window.__widgetToggleClicked)")
        )
        subscribe_clicked.append(
            page.evaluate("() => Boolean(window.__subscribeClicked)")
        )
        hidden_clicked.append(page.evaluate("() => Boolean(window.__hiddenClicked)"))

    _, _, completed = render_check_model._render_page(
        browser,
        serve(
            leaf_page(
                "Preview shifts",
                """
<h1>Preview shifts</h1>
<section id="jumping-section">
  <form method="dialog" id="jumping-form">
    <label id="jump-compact"><input type="radio" name="jump-state" value="compact" checked> Compact</label>
    <label id="jump-tall"><input type="radio" name="jump-state" value="tall"> Tall</label>
  </form>
  <article id="cand-1">
    <label id="cand-1-label"><input type="radio" name="design" value="1" checked> Design 1</label>
    <div id="jump-stage" style="block-size: 40px"></div>
  </article>
  <article id="cand-2">
    <label id="cand-2-label"><input type="radio" name="design" value="2"> Design 2</label>
  </article>
</section>
<section id="below-section">
  <div id="below-stage" style="block-size: 40px"></div>
  <form method="dialog" id="below-form">
    <button type="button" id="below-toggle" aria-pressed="false">Expand</button>
  </form>
</section>
<section id="bar-shift-section">
  <form method="dialog" id="bar-shift-form" style="display: flex; gap: 8px">
    <label id="bar-a"><input type="radio" name="bar-state" value="a" checked> A</label>
    <label id="bar-b"><input type="radio" name="bar-state" value="b"> B</label>
    <button type="button" id="bar-neighbor" aria-pressed="false">Neighbor</button>
  </form>
  <form method="dialog" id="bold-shift-form" style="display: flex; gap: 4px">
    <button type="button" class="bold-pill" id="bold-pill-a" aria-pressed="true">Current baseline</button>
    <button type="button" class="bold-pill" id="bold-pill-b" aria-pressed="false">Tinted neutral</button>
    <button type="button" class="bold-pill" id="bold-pill-c" aria-pressed="false">Soft accent</button>
  </form>
</section>
<section id="grow-section">
  <form method="dialog" id="grow-form" style="display: flex; justify-content: center">
    <button type="button" id="grow-toggle" aria-pressed="false">Center</button>
  </form>
</section>
<section id="shrink-btn-section">
  <form method="dialog" id="shrink-btn-form" style="display: flex; justify-content: flex-end; gap: 8px">
    <button type="button" id="shrink-btn-toggle" aria-pressed="false">Play loop</button>
    <button type="button" id="shrink-btn-sibling" aria-pressed="true">Above passage</button>
  </form>
</section>
<section id="grow-btn-section">
  <form method="dialog" id="grow-btn-form" style="display: flex; justify-content: flex-end; gap: 8px">
    <button type="button" id="grow-btn-toggle" aria-pressed="true">Pause</button>
    <button type="button" id="grow-btn-sibling" aria-pressed="true">Above passage</button>
    <button type="button" id="grow-btn-other" aria-pressed="false">Floating panel</button>
  </form>
</section>
<section id="unwrapped-section">
  <lf-group id="unwrapped-group" label="Unwrapped preview">
    <unwrapped-preview id="unwrapped-sim">
      <div id="unwrapped-bar" role="group" style="display: flex; gap: 8px">
        <button type="button" id="unwrapped-step-1" aria-pressed="true">Step 1</button>
        <button type="button" id="unwrapped-step-2" aria-pressed="false">Step 2</button>
      </div>
      <div id="unwrapped-stage">
        <div id="unwrapped-spacer" style="block-size: 0px"></div>
        <button type="button" id="unwrapped-stage-btn">Stage icon</button>
      </div>
      <div id="unwrapped-play-bar" style="display: flex; justify-content: flex-end; gap: 8px">
        <button type="button" id="unwrapped-play" aria-pressed="false">Play loop</button>
      </div>
    </unwrapped-preview>
  </lf-group>
  <lf-widget-toggle id="registered-widget-toggle"></lf-widget-toggle>
  <lf-group id="sibling-options-group" label="Toggle beside options">
    <button type="button" id="group-direct-toggle" aria-pressed="false">Show details</button>
    <lf-options id="sibling-multi-options" multiple>
      <lf-option id="sib-opt-a" label="Alpha"><strong>Alpha</strong></lf-option>
      <lf-option id="sib-opt-b" label="Beta"><strong>Beta</strong></lf-option>
    </lf-options>
  </lf-group>
</section>
<section id="nested-scroll-section" style="block-size: 120px; overflow-y: auto">
  <div style="block-size: 40px"></div>
  <form method="dialog" id="nested-scroll-form">
    <button type="button" id="nested-scroll-toggle" aria-pressed="false">Scroll pane</button>
  </form>
  <div style="block-size: 240px"></div>
</section>
<section id="anchored-scroll-section" style="block-size: 120px; overflow-y: auto">
  <div id="anchored-above" style="block-size: 160px"></div>
  <div style="block-size: 40px">Anchor</div>
  <form method="dialog" id="anchored-scroll-form">
    <button type="button" id="anchored-scroll-toggle" aria-pressed="false">Anchored</button>
  </form>
  <div style="block-size: 200px"></div>
</section>
<section id="filter-section">
  <form method="dialog" id="filter-form">
    <label><input type="checkbox" id="show-more"> Show more rows</label>
  </form>
  <div id="filter-rows" style="block-size: 40px"></div>
  <p id="filter-prose">Explanatory note below the preview in the same section.</p>
</section>
<section id="after-filter"><p>Content below filter.</p></section>
<section id="stacked-section">
  <form method="dialog" id="stacked-form">
    <label id="stack-compact"><input type="radio" name="stack-state" value="compact" checked> Compact</label>
    <label id="stack-tall"><input type="radio" name="stack-state" value="tall"> Tall</label>
    <fieldset id="hidden-stack-fs" class="hidden-panel">
      <label><input type="radio" name="hidden-opt" value="a" checked> Hidden A</label>
      <label><input type="radio" name="hidden-opt" value="b"> Hidden B</label>
    </fieldset>
  </form>
  <article id="stack-cand-1">
    <label id="stack-cand-1-label"><input type="radio" name="stack-design" value="1" checked> Stacked 1</label>
    <div id="stack-stage" class="stack-grid">
      <div id="stack-p-compact" style="block-size: 40px">Short</div>
      <div id="stack-p-tall" class="hidden-panel" style="block-size: 180px">Long</div>
    </div>
  </article>
  <article id="stack-cand-2">
    <label id="stack-cand-2-label"><input type="radio" name="stack-design" value="2"> Stacked 2</label>
  </article>
</section>
<section id="playground-shift-section">
  <lf-group id="shifting-pg-group" label="Pick a policy">
    <lf-playground id="shifting-pg" submit-label="Use policy">
      <aside id="shifting-aside">
        <fieldset>
          <legend>Policy</legend>
          <label id="pg-short"><input type="radio" name="policy" value="short" checked> Short</label>
          <label id="pg-long"><input type="radio" name="policy" value="long"> Long</label>
        </fieldset>
      </aside>
      <div id="pg-rows">
        <div id="pg-summary" style="block-size: 30px">Summary</div>
        <div id="pg-row-1" style="block-size: 32px">Row 1</div>
      </div>
      <lf-playground-output>Apply <output for="policy"></output>.</lf-playground-output>
    </lf-playground>
  </lf-group>
  <lf-group id="preset-pg-group" label="Pick a preset">
    <lf-playground id="preset-pg" submit-label="Use preset">
      <aside id="preset-aside">
        <label>Scale <input type="range" name="scale" min="1" max="3" value="1"></label>
      </aside>
      <lf-playground-preset id="preset-base" label="Base">
        <lf-playground-setting for="scale" value="1"></lf-playground-setting>
      </lf-playground-preset>
      <lf-playground-preset id="preset-tall" label="Tall">
        <lf-playground-setting for="scale" value="3"></lf-playground-setting>
      </lf-playground-preset>
      <div id="preset-stage">
        <div id="preset-summary" style="block-size: 20px">Base summary</div>
        <div id="preset-stage-row" style="block-size: 32px">Compared row</div>
      </div>
      <lf-playground-output>Use scale <output for="scale"></output>.</lf-playground-output>
    </lf-playground>
  </lf-group>
  <lf-group id="steady-pg-group" label="Pick a steady mode">
    <lf-playground id="steady-pg" submit-label="Use steady">
      <aside id="steady-aside">
        <fieldset>
          <legend>Mode</legend>
          <label id="steady-a"><input type="radio" name="mode" value="a" checked> A</label>
          <label id="steady-b"><input type="radio" name="mode" value="b"> B</label>
        </fieldset>
      </aside>
      <div id="steady-stage">
        <div id="steady-box" style="min-block-size: 80px">Steady summary</div>
        <div id="steady-row" style="block-size: 32px">Steady row</div>
      </div>
      <lf-playground-output>Apply <output for="mode"></output>.</lf-playground-output>
    </lf-playground>
  </lf-group>
</section>
<section id="ordinary-prose-section">
  <button id="ordinary-prose-toggle" aria-pressed="false">Show notes</button>
  <div id="ordinary-prose-spacer" style="block-size: 20px"></div>
  <p id="ordinary-prose">Downstream prose in the same section may move.</p>
</section>
<section id="ordinary-next-section">
  <label><input type="radio" name="other-sec-radio" value="1" checked> Unrelated radio</label>
</section>
<section id="untyped-btn-section">
  <div id="untyped-bar"><button id="untyped-toggle" aria-pressed="false">Compare states</button></div>
</section>
<section id="tuning-edge-section">
  <lf-playground id="wrapped-pg" explore>
    <div id="wrapped-shell">
      <fieldset id="wrapped-fs">
        <label><input type="radio" name="wrapped-mode" value="a" checked> A</label>
        <label><input type="radio" name="wrapped-mode" value="b"> B</label>
      </fieldset>
      <div id="wrapped-out" style="block-size: 30px; inline-size: 120px">Wrapped output</div>
    </div>
  </lf-playground>
  <lf-playground id="rebuild-pg" explore>
    <div id="rebuild-bar">
      <label><input type="checkbox" id="rebuild-first"> First</label>
      <label><input type="checkbox" id="rebuild-second"> Second</label>
    </div>
    <div id="rebuild-spacer" style="block-size: 20px"></div>
    <div id="rebuild-stage" style="block-size: 30px">Rebuilt stage</div>
  </lf-playground>
  <lf-playground id="split-cards-pg" explore>
    <div id="split-cards">
      <article><label><input type="radio" name="split-card" value="a" checked> Card A</label></article>
      <article><label><input type="radio" name="split-card" value="b"> Card B</label></article>
    </div>
    <div id="split-spacer" style="block-size: 20px"></div>
    <div id="split-card-stage" style="block-size: 30px">Split stage</div>
  </lf-playground>
  <lf-playground id="subscribe-pg" explore>
    <form id="subscribe-form" action="/subscribe">
      <label><input type="checkbox" id="subscribe-cb"> Subscribe</label>
    </form>
    <div id="subscribe-note" style="block-size: 30px">Newsletter note</div>
  </lf-playground>
  <lf-playground id="collision-pg" explore>
    <div id="idless-btn-group" role="group">
      <button type="button" aria-pressed="true">One</button>
      <button type="button" aria-pressed="false">Two</button>
      <button type="button" aria-pressed="false">Three</button>
    </div>
    <div id="idless-btn-spacer" style="block-size: 20px"></div>
    <div id="idless-btn-stage" style="block-size: 30px">Buttons stage</div>
  </lf-playground>
  <section id="same-name-cb-section">
    <form method="dialog" id="same-name-cbs">
      <label><input type="checkbox" name="flag"> Flag 1</label>
      <label><input type="checkbox" name="flag"> Flag 2</label>
    </form>
    <div id="same-name-cb-spacer" style="block-size: 20px"></div>
    <label><input type="radio" name="same-name-cand" value="1" checked> Candidate</label>
  </section>
  <section id="valueless-radio-section">
    <form method="dialog" id="valueless-radios">
      <label><input type="radio" name="noval" checked> Choice 1</label>
      <label><input type="radio" name="noval"> Choice 2</label>
    </form>
    <div id="valueless-radio-spacer" style="block-size: 20px"></div>
    <label><input type="radio" name="valueless-cand" value="1" checked> Candidate</label>
  </section>
</section>
<dialog open id="modal-box">
  <form method="dialog" id="modal-form">
    <label><input type="radio" name="modal-state" value="one" checked> One</label>
    <label><input type="radio" name="modal-state" value="two"> Two</label>
  </form>
</dialog>
<script type="module">
  document.getElementById("anchored-scroll-section").scrollTop = 180;
  document.getElementById("jumping-form").addEventListener("change", (event) => {
    document.getElementById("jump-stage").style.blockSize =
      event.target.value === "tall" ? "180px" : "40px";
  });
  document.getElementById("below-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    document.getElementById("below-stage").style.blockSize = next ? "140px" : "40px";
  });
  document.getElementById("bar-shift-form").addEventListener("change", (event) => {
    document.getElementById("bar-b").style.paddingInline =
      event.target.value === "b" ? "30px" : "";
  });
  document.getElementById("grow-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    event.currentTarget.style.paddingInline = next ? "24px" : "";
  });
  document.getElementById("shrink-btn-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    event.currentTarget.textContent = next ? "Pause" : "Play loop";
  });
  document.getElementById("grow-btn-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    event.currentTarget.textContent = next ? "Pause" : "Play loop";
  });
  document.getElementById("unwrapped-step-2").addEventListener("click", () => {
    document.getElementById("unwrapped-step-1").setAttribute("aria-pressed", "false");
    document.getElementById("unwrapped-step-2").setAttribute("aria-pressed", "true");
    document.getElementById("unwrapped-spacer").style.blockSize = "40px";
  });
  document.getElementById("unwrapped-play").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    event.currentTarget.textContent = next ? "Pause" : "Play loop";
  });
  document.getElementById("group-direct-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
  });
  document.getElementById("nested-scroll-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    document.getElementById("nested-scroll-section").scrollTop = next ? 30 : 0;
  });
  document.getElementById("anchored-scroll-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    document.getElementById("anchored-above").style.blockSize = next ? "220px" : "160px";
  });
  document.getElementById("show-more").addEventListener("change", (event) => {
    document.getElementById("filter-rows").style.blockSize =
      event.target.checked ? "180px" : "40px";
  });
  document.getElementById("bold-shift-form").addEventListener("click", (event) => {
    const btn = event.target.closest(".bold-pill");
    if (!btn) return;
    for (const pill of document.querySelectorAll("#bold-shift-form .bold-pill")) {
      pill.setAttribute("aria-pressed", String(pill === btn));
    }
  });
  document.getElementById("stacked-form").addEventListener("change", (event) => {
    const tall = event.target.value === "tall";
    document.getElementById("stack-p-compact").classList.toggle("hidden-panel", tall);
    document.getElementById("stack-p-tall").classList.toggle("hidden-panel", !tall);
  });
  document.getElementById("shifting-aside").addEventListener("change", (event) => {
    const long = event.target.value === "long";
    const summary = document.createElement("div");
    summary.id = "pg-summary";
    summary.style.blockSize = long ? "90px" : "30px";
    summary.textContent = "Summary";
    const row = document.createElement("div");
    row.id = "pg-row-1";
    row.style.blockSize = "32px";
    row.textContent = long ? "Row 1 (long)" : "Row 1";
    document.getElementById("pg-rows").replaceChildren(summary, row);
  });
  const presetPg = document.getElementById("preset-pg");
  const syncPresetStage = () => {
    const tall = presetPg.getAttribute("data-lf-playground-field-scale") === "3";
    document.getElementById("preset-summary").style.blockSize = tall ? "75px" : "20px";
  };
  new MutationObserver(syncPresetStage).observe(presetPg, {
    attributes: true,
    attributeFilter: ["data-lf-playground-field-scale"],
  });
  document.getElementById("wrapped-fs").addEventListener("change", (event) => {
    const out = document.getElementById("wrapped-out");
    const moved = event.target.value === "b";
    out.style.blockSize = moved ? "60px" : "30px";
    out.style.marginTop = moved ? "60px" : "0px";
    out.style.marginLeft = moved ? "80px" : "0px";
  });
  const bindRebuild = () => {
    const first = document.getElementById("rebuild-first");
    const second = document.getElementById("rebuild-second");
    first.addEventListener("change", () => {
      const checked = first.checked;
      const bar = document.getElementById("rebuild-bar");
      bar.innerHTML =
        `<label><input type="checkbox" id="rebuild-first" ${checked ? "checked" : ""}> First</label>` +
        `<label><input type="checkbox" id="rebuild-second"> Second</label>`;
      bindRebuild();
    });
    second.addEventListener("change", () => {
      document.getElementById("rebuild-spacer").style.blockSize = second.checked
        ? "110px"
        : "20px";
    });
  };
  bindRebuild();
  document.getElementById("split-cards").addEventListener("change", (event) => {
    document.getElementById("split-spacer").style.blockSize =
      event.target.value === "b" ? "65px" : "20px";
  });
  document.getElementById("ordinary-prose-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    document.getElementById("ordinary-prose-spacer").style.blockSize = next ? "80px" : "20px";
  });
  document.getElementById("untyped-toggle").addEventListener("click", (event) => {
    const next = event.currentTarget.getAttribute("aria-pressed") !== "true";
    event.currentTarget.setAttribute("aria-pressed", String(next));
    event.currentTarget.textContent = next ? "Stop" : "Compare states";
  });
  document.getElementById("subscribe-cb").addEventListener("change", () => {
    window.__subscribeClicked = true;
  });
  document.getElementById("hidden-stack-fs").addEventListener("change", () => {
    window.__hiddenClicked = true;
  });
  document.querySelectorAll("#idless-btn-group button").forEach((btn, idx, all) => {
    btn.addEventListener("click", () => {
      all.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      document.getElementById("idless-btn-spacer").style.blockSize =
        idx === 2 ? "110px" : "20px";
    });
  });
  document.querySelectorAll("#same-name-cbs input")[1].addEventListener("change", (e) => {
    document.getElementById("same-name-cb-spacer").style.blockSize = e.target.checked
      ? "110px"
      : "20px";
  });
  document.querySelectorAll("#valueless-radios input")[1].addEventListener("change", () => {
    document.getElementById("valueless-radio-spacer").style.blockSize = "110px";
  });
</script>
""",
                head="<style>"
                ".stack-grid { display: grid; grid-template-columns: minmax(0, 1fr); }"
                ".stack-grid > * { grid-area: 1 / 1; }"
                ".hidden-panel { visibility: hidden; }"
                ".bold-pill { padding-inline: 8px; }"
                '.bold-pill[aria-pressed="true"] { padding-inline: 9px; }'
                "</style>",
            ),
            layer_registry={
                "lf-widget-toggle": element_declaration("lf-widget-toggle")
            },
            layer_widgets={"lf-widget-toggle.js": widget_source},
        ),
        {"width": 1200, "height": 900},
        3_000,
        [],
        then=check_page,
    )
    assert completed, findings
    assert widget_clicked == [False]
    assert subscribe_clicked == [False]
    assert hidden_clicked == [False]
    # Only playgrounds post `tune` during the sweep; sibling lf-options and unrelated
    # registered widget views never post or get clicked.
    assert set(posted_events) <= {
        ("shifting-pg", "tune"),
        ("preset-pg", "tune"),
        ("steady-pg", "tune"),
    }, posted_events
    by_form = {f.at: f for f in findings if f.code == "preview-shift"}
    assert set(by_form) == {
        "<form id=jumping-form>",
        "<form id=below-form>",
        "<form id=bar-shift-form>",
        "<form id=bold-shift-form>",
        "<form id=grow-form>",
        "<form id=shrink-btn-form>",
        "<form id=grow-btn-form>",
        "<div id=unwrapped-play-bar>",
        "<form id=nested-scroll-form>",
        "<aside id=shifting-aside>",
        "<header> in <lf-playground id=preset-pg>",
        "<fieldset id=wrapped-fs>",
        "<lf-playground id=rebuild-pg>",
        "<lf-playground id=split-cards-pg>",
        "<div id=untyped-bar>",
        "<div id=idless-btn-group>",
        "<form id=same-name-cbs>",
        "<form id=valueless-radios>",
    }, findings

    pg_shift = by_form["<aside id=shifting-aside>"]
    assert pg_shift.severity == "advice"
    assert pg_shift.values["moved"] == "<div id=pg-row-1>"
    assert pg_shift.values["px"] == 60
    assert pg_shift.values["direction"] == "down"
    assert pg_shift.values["in_bar"] is False
    assert "culprit" not in pg_shift.values

    preset_shift = by_form["<header> in <lf-playground id=preset-pg>"]
    assert preset_shift.severity == "advice"
    assert preset_shift.values["moved"] == "<div id=preset-stage-row>"
    assert preset_shift.values["px"] == 55
    assert preset_shift.values["direction"] == "down"
    assert preset_shift.values["in_bar"] is False

    wrapped_shift = by_form["<fieldset id=wrapped-fs>"]
    assert wrapped_shift.severity == "advice"
    assert wrapped_shift.values["moved"] == "<div id=wrapped-out>"
    assert wrapped_shift.values["px"] == 80
    assert wrapped_shift.values["direction"] == "right"
    assert "hold the preview's width across states" in str(wrapped_shift)

    rebuild_shift = by_form["<lf-playground id=rebuild-pg>"]
    assert rebuild_shift.values["moved"] == "<div id=rebuild-stage>"
    assert rebuild_shift.values["px"] == 90
    assert rebuild_shift.values["direction"] == "down"

    split_shift = by_form["<lf-playground id=split-cards-pg>"]
    assert split_shift.values["moved"] == "<div id=split-card-stage>"
    assert split_shift.values["px"] == 45

    untyped_shift = by_form["<div id=untyped-bar>"]
    assert untyped_shift.values["direction"] == "narrower"
    assert untyped_shift.values["in_bar"] is True
    assert untyped_shift.values["px"] >= 20

    assert by_form["<div id=idless-btn-group>"].values["px"] == 90
    assert by_form["<form id=same-name-cbs>"].values["px"] == 90
    assert by_form["<form id=valueless-radios>"].values["px"] == 90

    jump = by_form["<form id=jumping-form>"]
    assert jump.severity == "advice"
    assert jump.values["moved"] == "<label id=cand-2-label>"
    assert jump.values["px"] == 140
    assert jump.values["direction"] == "down"
    assert jump.values["label"] == "Tall"
    assert jump.values["in_bar"] is False
    assert "hold the preview's height across states" in str(jump)

    below = by_form["<form id=below-form>"]
    assert below.severity == "advice"
    assert below.values["px"] == 100
    assert below.values["direction"] == "down"
    assert below.values["in_bar"] is True
    assert "place controls above the preview" in str(below)

    bar = by_form["<form id=bar-shift-form>"]
    assert bar.severity == "advice"
    assert bar.values["moved"] == "<button id=bar-neighbor>"
    assert bar.values["direction"] == "right"
    assert bar.values["px"] >= 20
    assert bar.values["in_bar"] is True
    assert "keep control sizes constant" in str(bar)
    assert str(bar).count("<form id=bar-shift-form>") == 1

    grown = by_form["<form id=grow-form>"]
    assert grown.severity == "advice"
    assert grown.values["direction"] == "wider"
    assert grown.values["px"] >= 15
    assert "made it wider by" in str(grown)

    shrunk = by_form["<form id=shrink-btn-form>"]
    assert shrunk.severity == "advice"
    assert shrunk.values["moved"] == "<button id=shrink-btn-toggle>"
    assert shrunk.values["direction"] == "narrower"
    assert shrunk.values["px"] >= 15
    assert shrunk.values["in_bar"] is True
    assert "made it narrower by" in str(shrunk)
    assert "keep control sizes constant" in str(shrunk)

    grown_edge = by_form["<form id=grow-btn-form>"]
    assert grown_edge.severity == "advice"
    assert grown_edge.values["direction"] == "wider"
    assert grown_edge.values["px"] >= 15
    assert "made it wider by" in str(grown_edge)

    unwrapped = by_form["<div id=unwrapped-play-bar>"]
    assert unwrapped.severity == "advice"
    assert unwrapped.values["direction"] == "narrower"
    assert unwrapped.values["px"] >= 15
    assert "made it narrower by" in str(unwrapped)

    bold = by_form["<form id=bold-shift-form>"]
    assert bold.severity == "advice"
    assert bold.values["in_bar"] is True
    assert 1 <= bold.values["px"] < 4
    assert "keep control sizes constant" in str(bold)

    nested = by_form["<form id=nested-scroll-form>"]
    assert nested.severity == "advice"
    assert nested.values["moved"] == "<button id=nested-scroll-toggle>"
    assert nested.values["direction"] == "up"
    assert nested.values["px"] == 30
    assert nested.values["in_bar"] is True


def test_preview_switch_exception_is_reported_through_render_revision(browser, serve):
    """Running preview-shift last via `after` still collects page exceptions thrown
    by a preview switch's handler in `render_revision`."""
    source = leaf_page(
        "Throwing preview switch",
        """
<section id="throw-sec">
  <form method="dialog" id="throw-form">
    <label><input type="checkbox" id="throw-cb"> Crash preview</label>
  </form>
  <div id="throw-stage">Stage</div>
</section>
<script type="module">
  document.getElementById("throw-cb").addEventListener("change", () => {
    throw new Error("preview switch boom");
  });
</script>
""",
    )
    reading = render_check_model.render_revision(browser.unwatched, serve(source))
    assert any(
        f.code in ("page-exception", "console-error")
        and "preview switch boom" in str(f)
        for f in reading.failures
    ), reading.failures


# A module that draws an attribute of its own on its element.
MOOD_WIDGET = """
import {{ Html, Schema }} from '/vendor/effect-ui.js';
import {{ defineWidget, drawAuthored, drawRoot, widgetProps }} from '/runtime/effect-widget.js';

const MoodWidget = Html.component({{
  name: 'MoodWidget',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}}).make({{
  init: () => null,
  update: {{}},
  view: (h) =>
    drawRoot(h, (root) =>
      root
        .attr('mood', 'calm')
        .attr('translate', 'no')
        .children(drawAuthored(h, h.props.children ?? []))),
}});

export default defineWidget('{tag}', MoodWidget);
"""


def test_the_gate_names_an_undeclared_attribute_only_where_the_schema_is_closed(
    browser, serve
):
    """A module that writes an attribute its declaration doesn't name is told, since no
    version can carry it, unless HTML gives the attribute to every element, as it gives
    `translate`. A declaration that opens its attribute schema admits attributes it
    doesn't name, so the gate has nothing to say of the same write."""
    boxes = {tag: element_declaration(tag) for tag in ("lf-shut-box", "lf-open-box")}
    boxes["lf-open-box"]["attributes"]["additionalProperties"] = True
    reading = render_check_model.render_revision(
        browser,
        serve(
            leaf_page(
                "Boxes",
                "<h1>Boxes</h1>"
                + "".join(
                    f'<{tag} id="{tag.removeprefix("lf-")}"><p>Words.</p></{tag}>'
                    for tag in boxes
                ),
            ),
            layer_registry=boxes,
            layer_widgets={f"{tag}.js": MOOD_WIDGET.format(tag=tag) for tag in boxes},
        ),
        served_timeout_ms=3000,
    )
    undeclared = [f for f in reading.findings if f.code == "undeclared-attr"]

    assert [(f.values["tag"], f.values["attr"]) for f in undeclared] == [
        ("lf-shut-box", "mood")
    ], reading.findings


def _panel(name: str) -> str:
    return f'<section id="{name}"><h2>{name}</h2><p>Words.</p></section>'


# Four drawings in the idiom. The first is drawn wider than the column holds, so the fit
# takes its 11.5px labels to under half. The second is fitted by the same fraction, and
# its 28px labels survive it. The third keeps its natural size, with a step glyph the
# page sets at 9px. The fourth is fitted like the first, but none of its words is drawn:
# one label sits in <defs>, and the other's only run is a tspan out of the layout.
DRAWN_LABELS_PAGE = leaf_page(
    "drawn labels",
    """
<h1>Rollout</h1>
<figure id="squeezed">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout stages">
    <text x="20" y="40">canary</text>
    <text x="560" y="40">region</text>
    <text x="1100" y="40">global</text>
  </svg>
</figure>
<figure id="large">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout headline">
    <text x="20" y="60" font-size="28">canary</text>
    <text x="1100" y="60" font-size="28">global</text>
  </svg>
</figure>
<figure id="natural">
  <svg class="lf-drawing" width="200" viewBox="0 0 200 40" role="img" aria-label="Step one">
    <circle class="mark" cx="20" cy="20" r="7" />
    <text class="glyph" style="font-size: 9px" x="20" y="20">1</text>
    <text class="small" x="40" y="24">note</text>
  </svg>
</figure>
<figure id="undrawn">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout key">
    <defs><text x="20" y="40">draft</text></defs>
    <rect class="mark" x="20" y="60" width="200" height="40" />
    <text x="20" y="40"><tspan display="none">paused</tspan></text>
  </svg>
</figure>
""",
)


def test_user_view_checks_read_current_geometry_without_changing_the_page(
    browser, serve
):
    """A passive reading exposes layout and measured checks at the actual width.

    The same drawing's labels shrink further on a narrower window; large labels are
    clean at desktop and cross the stated threshold on mobile. A closed disclosure's
    arrangement is no part of the view until opened. The column is block flow, so the
    reading holds only the page's own flex rows. Reading leaves
    the DOM, focus, selection, and scroll position intact.
    """
    source = DRAWN_LABELS_PAGE.replace(
        "<h1>Rollout</h1>",
        '<h1>Rollout</h1><div id="arrangement" style="display:flex; gap:16px">'
        "<p>Canary</p><p>Global</p></div>"
        "<details><summary>Later</summary>"
        '<div id="later-arrangement" style="display:flex; gap:16px">'
        "<p>Europe</p><p>Asia</p></div></details>",
    )
    page = open_page(browser, serve(source, packages=()))

    def read():
        return page.evaluate(
            """async () => {
              const {readViewChecks} = await import('/probes/view.js');
              const before = {
                html: document.documentElement.outerHTML,
                focus: document.activeElement,
                selection: getSelection().toString(),
                scroll: [document.scrollingElement.scrollLeft,
                         document.scrollingElement.scrollTop],
              };
              const observer = new MutationObserver(() => {});
              observer.observe(document, {subtree:true, childList:true,
                                          attributes:true, characterData:true});
              const reading = readViewChecks([]);
              const mutations = observer.takeRecords().length;
              observer.disconnect();
              return {reading, unchanged:
                mutations === 0 &&
                before.html === document.documentElement.outerHTML &&
                before.focus === document.activeElement &&
                before.selection === getSelection().toString() &&
                before.scroll[0] === document.scrollingElement.scrollLeft &&
                before.scroll[1] === document.scrollingElement.scrollTop};
            }"""
        )

    desktop = read()
    page.set_viewport_size({"width": 600, "height": 900})
    rendered(page)
    narrow = read()

    assert desktop["unchanged"] and narrow["unchanged"]
    for result in (desktop, narrow):
        reading = result["reading"]
        (arrangement,) = reading["layout"]["arrangement"]
        assert arrangement["at"] == "<div id=arrangement>"
        assert arrangement["rows"] == "2"
        assert page.locator(arrangement["path"]).get_attribute("id") == "arrangement"
        assert reading["checks"]["horizontal_overflow_px"] == 0
        assert reading["checks"]["overflowing_regions"] == []
        assert reading["checks"]["shrunk_labels"]["threshold_px"] == 10
    (drawing,) = desktop["reading"]["checks"]["shrunk_labels"]["drawings"]
    assert drawing["at"] == "<svg> in <figure id=squeezed>"
    assert drawing["labels"] == 3
    small = narrow["reading"]["checks"]["shrunk_labels"]["drawings"]
    assert {drawing["at"] for drawing in small} == {
        "<svg> in <figure id=squeezed>",
        "<svg> in <figure id=large>",
    }
    assert small[0]["drawn"] < drawing["drawn"]

    page.get_by_text("Later", exact=True).click()
    rendered(page)
    opened = read()
    assert opened["unchanged"]
    arrangement, later = opened["reading"]["layout"]["arrangement"]
    assert arrangement["at"] == "<div id=arrangement>"
    assert later["at"] == "<div id=later-arrangement>"
    assert later["rows"] == "2"
    assert page.locator(later["path"]).get_attribute("id") == "later-arrangement"


def test_user_view_checks_ask_nothing_inside_what_the_browser_skips(browser, serve):
    """The reading of the user's view walks what the browser draws: of a folded panel,
    a closed disclosure and a box out of view under `content-visibility: auto`, it asks
    no more than each child whether it is drawn, and its walk of what is drawn asks only
    a folded panel's first child. Asking about what they hold would make the browser
    style it first, and a page of long documents in tabs is almost all such content
    (`drawnElements` in runtime/lib/shadow-tree.js)."""
    held = "".join(f"<div><p>Row {n}</p><p>More {n}</p></div>" for n in range(20))
    lines = "".join(f"<p>Line {n}</p>" for n in range(20))
    source = leaf_page(
        "Skipped content",
        '<h1 id="t">Skipped content</h1>'
        f'<div id="folded" hidden="until-found">{held}</div>'
        f'<div id="flat" hidden="until-found">{lines}</div>'
        f'<details id="shut"><summary>More</summary>{held}</details>'
        f'<div id="away" style="content-visibility: auto; margin-top: 4000px">{held}</div>',
    )
    page = open_page(browser, serve(source))
    reading = page.evaluate(
        """async () => {
          const {readViewChecks} = await import('/probes/view.js');
          const {drawnElements} = await import('/runtime/lib/shadow-tree.js');
          const boxes = ['folded', 'shut', 'away'].map(id => document.getElementById(id));
          const skipped = boxes.every(box =>
            !box.querySelector('p').checkVisibility({contentVisibilityAuto: true}));
          const asked = new Set();
          const watch = (owner, name, subject) => {
            const original = owner[name];
            owner[name] = function (...args) {
              asked.add(subject(this, args));
              return original.apply(this, args);
            };
            return () => { owner[name] = original; };
          };
          const restores = [
            ...['checkVisibility', 'getBoundingClientRect', 'getClientRects'].map(name =>
              watch(Element.prototype, name, (self) => self)),
            watch(window, 'getComputedStyle', (_, [element]) => element),
          ];
          let inside, flat;
          try {
            readViewChecks([]);
            inside = boxes.flatMap(box =>
              [...box.querySelectorAll(':scope > * *')].some(el => asked.has(el)) ? [box.id] : []);
            asked.clear();
            drawnElements(document.body);
            flat = [...document.getElementById('flat').children].filter(el => asked.has(el)).length;
          } finally { restores.forEach(restore => restore()); }
          return {skipped, inside, flat};
        }"""
    )
    assert reading["skipped"], "a box drew what it holds, so the reading proves nothing"
    assert reading["inside"] == [], reading
    assert reading["flat"] == 1, reading


def test_user_view_checks_read_what_a_box_draws_beside_a_child_it_does_not(
    browser, serve
):
    """A box on screen under `content-visibility: auto` draws the children beside one
    that draws no box, and a closed disclosure draws its summary wherever the summary
    stands, even one that draws no box of its own, so the reading of the user's view
    reads the drawings each shows."""

    def drawing(words):
        return (
            '<svg viewBox="0 0 1000 100" style="width:250px;font-size:20px">'
            f'<text x="10" y="30">{words}</text></svg>'
        )

    source = leaf_page(
        "Drawn beside",
        '<h1 id="t">Drawn beside</h1>'
        '<section id="auto" style="content-visibility: auto"><span hidden>Note</span>'
        f'<figure id="in-auto">{drawing("Auto label")}</figure></section>'
        f'<details id="late"><p>Folded</p><summary>{drawing("Summary label")}</summary>'
        "</details>"
        '<details id="boxless"><p><i>Folded</i></p><summary style="display: contents">'
        f"{drawing('Contents label')}</summary></details>",
    )
    page = open_page(browser, serve(source))
    assert page.evaluate(
        "() => document.querySelector('#in-auto svg').checkVisibility("
        "{contentVisibilityAuto: true}) && document.querySelector('#late summary svg')"
        ".checkVisibility({contentVisibilityAuto: true}) && document.querySelector("
        "'#boxless svg').checkVisibility({contentVisibilityAuto: true})"
    ), "a drawing is not drawn, so the reading proves nothing"
    reading = render_probes_model.evaluate_probe(page, "readViewChecks", [])
    assert {
        drawing["words"] for drawing in reading["checks"]["shrunk_labels"]["drawings"]
    } == {"Auto label", "Summary label", "Contents label"}, reading["checks"][
        "shrunk_labels"
    ]


@pytest.fixture
def dropped_entry_server(serve):
    """Keep the dropped request's server alive until the browser fixture closes it."""
    served = serve(leaf_page("dropped entry", "<h1>Dropped</h1>"), packages=())
    asked = threading.Event()
    release = threading.Event()

    class Drops(http_model.PageEndpoint):
        """Answers everything but the Leaf entry, which it accepts and drops."""

        def _get(self):
            if self.path.endswith("/leaf.js"):
                asked.set()
                release.wait()
                return None
            return super()._get()

    httpd = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0),
        http_model.page_endpoint(serve.page_dir, TOKEN, endpoint=Drops),
    )
    dropped = (
        urlsplit(served)
        ._replace(netloc=f"127.0.0.1:{httpd.server_address[1]}")
        .geturl()
    )
    with running_http_server(httpd):
        try:
            yield dropped, asked
        finally:
            release.set()


@pytest.fixture
def dropped_entry_page(dropped_entry_server, browser):
    """Make the browser fixture's context cleanup precede server teardown."""
    return browser.unwatched.new_page()


def test_an_unanswered_entry_fails_the_render_check(
    dropped_entry_server, dropped_entry_page
):
    dropped, asked = dropped_entry_server
    page = dropped_entry_page
    page.set_default_timeout(EXPECTED_STALL_MS)

    class ExistingPage:
        def new_page(self, **options):
            return page

    failures, _, completed = render_check_model._render_page(
        ExistingPage(),
        dropped,
        {"width": 1200, "height": 900},
        EXPECTED_STALL_MS,
        [],
    )
    assert asked.is_set(), "the browser never requested the held entry"
    assert completed is False
    assert [failure.code for failure in failures] == ["no-runtime"]


def test_browser_like_console_words_remain_console_diagnostics(browser):
    """An authored message cannot establish an HTTP failure by imitating Chrome."""
    page = browser.new_page()
    text = (
        "Failed to load resource: the server responded with a status of 404 (Not Found)"
    )
    page.evaluate("text => console.error(text)", text)
    [problem] = reported_browser_errors(page, text)
    assert problem.code == "console-error"
    assert problem.values == {"text": text, "url": ""}
    assert problem.said == text
    page.evaluate(
        "console.error('ordinary failure')\n//# sourceURL=http://page/author.js"
    )
    [problem] = reported_browser_errors(page, "ordinary failure")
    assert problem.values == {
        "text": "ordinary failure",
        "url": "http://page/author.js",
    }
    assert problem.said == "ordinary failure — http://page/author.js"


def test_a_module_import_a_navigation_cuts_off_is_no_problem(firefox_browser, serve):
    """Firefox says a module import failed to load where a reload cut it off, which
    fails no reader, so the page's watch drops that report; an import the browser could
    not complete is still one."""
    page = open_page(firefox_browser, serve(leaf_page("Cut off", "<p>Words.</p>")))
    load = """path => {
      const boot = document.querySelector('script[data-lf-entry]').dataset.lfEntry;
      import(new URL(path, new URL(boot, location.href)).href).catch(() => {});
    }"""
    # A module the page hasn't loaded, held unanswered, so the reload cuts it off.
    held = "runtime/validation.js?cut-off"
    page.route(lambda url: url.endswith(held), lambda route: None, times=1)
    with page.expect_request(lambda request: request.url.endswith(held)):
        page.evaluate(load, held)
    page.reload()
    page.route("**/runtime/not-served.js", lambda route: route.abort(), times=1)
    page.evaluate(load, "runtime/not-served.js")
    [problem] = reported_browser_errors(page, "Loading failed for the module")
    assert "not-served.js" in problem.values["text"], problem


def test_a_refused_document_reports_its_status_with_the_gate_failure(browser, serve):
    served = serve(leaf_page("Refused", "<h1>Refused</h1>"), packages=())
    refused = served.split("?")[0] + "?t=not-the-page-key"
    controlled = primed(
        browser.unwatched, lambda page: page.set_default_timeout(EXPECTED_STALL_MS)
    )
    failures, _, completed = render_check_model._render_page(
        controlled,
        refused,
        {"width": 1200, "height": 900},
        EXPECTED_STALL_MS,
        [],
    )
    assert completed is False
    [failure] = failures
    assert failure.code == "probe-failed"
    assert {
        "code": "console-error",
        "severity": "error",
        "values": {
            "text": "Failed to load resource: the server responded with a status of 401 (Unauthorized)",
            # The gate asks for the document startup recovery would not replace.
            "url": asked_again(refused),
        },
    } in failure.values["console"], failure

    assert "401 (Unauthorized)" in str(failure)


RECURSIVE_ROWS_PAGE = leaf_page(
    "recursive rows",
    """
  <div id="rows">
    <lf-pane id="upper" label="Upper"><div><p>Upper body</p><div style="height:600px"></div></div><footer style="height:120px">Tall actions</footer></lf-pane>
    <div id="lower">
      <lf-pane id="lower-left" label="Lower left"><div><p>Left body</p></div></lf-pane>
      <lf-pane id="lower-right" label="Lower right"><div><p>Right body</p></div></lf-pane>
    </div>
  </div>
""",
    head="""<style>
#rows { display: grid; gap: var(--lf-sp-4); }
#lower { display: grid; grid-template-columns: 1fr 1fr; gap: var(--lf-sp-4); }
</style>""",
    layout="workspace",
)


def test_recursive_rows_share_the_window_and_keep_pane_furniture_in_view(
    browser, serve
):
    """Rows in a full-height workspace's body split its height, and a pane's footer stays
    inside its row while the body above it scrolls. A window too short for the
    workspace hands the scroll to the page, where each pane takes its full height."""
    page = open_page(browser, serve(RECURSIVE_ROWS_PAGE))
    resized(page, 1200, 700)
    upper = page.locator("#upper")
    pane_scroll_behavior(page, upper, "bounded")
    boxes = page.evaluate(
        """() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          return {upper: box('#upper'), lower: box('#lower'),
                  footer: box('#upper > footer'), workspace: box('main')};
        }"""
    )
    assert boxes["lower"]["top"] >= boxes["upper"]["bottom"] - 1, boxes
    assert boxes["footer"]["bottom"] <= boxes["upper"]["bottom"] + 1, boxes
    assert boxes["workspace"]["bottom"] <= 700, boxes
    assert abs(boxes["upper"]["height"] - boxes["lower"]["height"]) <= 1, boxes

    resized(page, 1200, 420)
    pane_scroll_behavior(page, upper, "flow")
    flow = page.evaluate(
        """() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          return {upper: box('#upper'), lower: box('#lower')};
        }"""
    )
    assert flow["lower"]["top"] >= flow["upper"]["bottom"] - 1, flow
    assert flow["upper"]["height"] > 720, flow


def test_readiness_reopens_on_widget_preparation_and_retires_removed_work(
    browser, serve
):
    """Current widget preparation holds readiness; a removed owner's work retires.

    The pure coordinator tests cover ticket supersession. This browser case protects
    its integration with captured widgets, native removal, and the readiness facade.
    """
    readiness = "() => document.querySelector('script[data-lf-entry]').lfReadiness()"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Current readiness",
                '<lf-suggestion id="readiness"><lf-new>A proposed change.</lf-new></lf-suggestion>',
            )
        ),
    )
    assert page.evaluate(readiness) is None
    page.evaluate(
        """async () => {
          const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
          window.probeOlderSettled = false;
          const work = new Promise(resolve => { window.releaseProbeOlder = resolve; });
          window.probeOlder = work.then(() => { probeOlderSettled = true; });
          // Said from inside the widget, the work is its preparation.
          document.querySelector('#readiness lf-new')
            .dispatchEvent(new PendingTaskEvent(work));
        }"""
    )
    assert page.locator("body").get_attribute("data-lf-presented") == "1"
    assert page.evaluate(readiness) == "presented"
    page.locator("#readiness").evaluate("node => node.remove()")
    wait_until_ready(page)
    assert page.evaluate("() => probeOlderSettled") is False
    page.evaluate("() => releaseProbeOlder()")
    page.evaluate("() => probeOlder")
    assert page.evaluate(readiness) != "presented"


def test_an_async_reading_probe_leaves_the_page_unread_instead_of_awaited(
    browser, serve
):
    """Every shipped probe publishes a synchronous reading or readiness fact."""
    facade = (render_probes_model.PROBE_ROOT / "index.js").read_text()

    def hold_probe(page):
        page.route(
            "**/probes/index.js",
            lambda route: route.fulfill(
                status=200,
                content_type="text/javascript; charset=utf-8",
                body=facade.replace('from "./', 'from "/probes/')
                + "\nconst held = [];\n"
                + "export const invalidPaints = () =>"
                + " new Promise((settle) => held.push(settle));\n",
            ),
        )

    reading = render_check_model.render_revision(
        primed(browser, hold_probe), serve(LONG_PAGE), served_timeout_ms=3000
    )
    unread = [finding for finding in reading.findings if finding.unread]

    assert unread
    assert reading.failures == []
    assert all(
        "probe invalidPaints must be synchronous" in finding.values["error"]
        for finding in unread
    ), f"an async reading has to name itself, and this came back as {unread}"


SAMPLE_FAULT = (
    '<p id="practice">Practice.</p><script>function sampleFault() {'
    " throw new TypeError('thrown in the sample'); } sampleFault();</script>"
)


def test_a_devtools_issue_inside_nested_cross_origin_frames_is_unplaced(browser):
    """A same-origin inner frame cannot lend access through its outer boundary, so its
    issue is the page's, with no place (`DevtoolsIssues`)."""
    context = browser.new_context()
    context.route(
        "http://issue-top.local/**",
        lambda route: route.fulfill(
            body='<!doctype html><iframe src="http://issue-other.local/frame"></iframe>',
            content_type="text/html",
        ),
    )
    context.route(
        "http://issue-other.local/**",
        lambda route: route.fulfill(
            body="<!doctype html><iframe srcdoc='<img alt=\"An issue node\">'></iframe>",
            content_type="text/html",
        ),
    )
    page = context.new_page()
    page.goto("http://issue-top.local/")
    node = page.frame_locator("iframe").frame_locator("iframe").locator("img")
    expect(node).to_have_count(1)
    assert node.evaluate(
        f"node => ({render_check_readings._ISSUE_NODE}).call(node)"
    ) == {"at": "", "owned": True}


def test_a_rendering_turn_is_polled_from_the_driver(browser, serve):
    """A stopped compositor cannot strand the gate inside page.evaluate."""

    def stop_presenting_frames(page):
        # Runs after the driver's own init script, so it replaces what that installed.
        page.add_init_script(
            "globalThis.__leafRenderDriver = Object.freeze({"
            "...globalThis.__leafRenderDriver, framePresented: () => false });"
        )

    reading = render_check_model.render_revision(
        primed(browser, stop_presenting_frames),
        serve(LONG_PAGE),
        served_timeout_ms=3000,
    )
    unread = [finding for finding in reading.findings if finding.unread]

    assert unread
    assert reading.failures == []
    assert all(
        "no rendering update arrived within 3000ms" in f.values["error"] for f in unread
    ), unread


def test_a_rendering_turn_ends_after_its_intersection_observer_deliveries(
    browser, serve
):
    """A reader waiting on a rendering turn sees what that turn's IntersectionObserver
    callbacks did, such as a Copy control leaving layout once a resize and a scroll
    put its code block more than a screen away. Chrome runs those callbacks in a task
    after one the animation frame queues, so a turn marked from that task would let
    `rendered` read the page before those callbacks ran."""
    page = open_page(browser, serve(LONG_PAGE))
    rendered(page)
    marked_first = page.evaluate(
        """() => new Promise(resolve => {
          const driver = globalThis.__leafRenderDriver;
          const turn = driver.requestFrame();
          const observer = new IntersectionObserver(() => {
            observer.disconnect();
            resolve(driver.framePresented(turn));
          });
          observer.observe(document.body);
        })"""
    )
    assert marked_first is False


def test_a_reload_mid_flight_never_wedges_round_trip(browser, serve, monkeypatch):
    """A navigation ends a trip the browser reports for neither kind, and the ledger
    must not carry it into the next document or every later wait there runs its
    timeout out.

    Accept-all is how a real sweep gets here: it answers its questions one awaited
    trip at a time, so a reload after the press lands mid-cascade and kills an
    /api/event POST that then produces no `response` and no `requestfailed`.
    The held answer puts the navigation on that exact edge. The ledger is the
    document's, so what can still go wrong is the new
    document's own first trip: the same press again has to be counted there, and the
    attempt it puts in the outbox has to leave it with an outcome."""
    url = serve(CHANGE_SHAPES_PAGE)
    # The interrupted request is absent from the new document's console: the navigation
    # clears the old document and its in-flight trip together.
    page = open_page(browser, url)
    answer_ready = threading.Event()
    release_answer = threading.Event()
    reload_committed = threading.Event()
    document_path = urlsplit(url).path
    native_json = http_model.PageEndpoint.json_body

    def hold_first_event_answer(endpoint, *args, **kwargs):
        if (
            endpoint.method == "POST"
            and endpoint.path == "/api/event"
            and not answer_ready.is_set()
        ):
            answer_ready.set()
            release_answer.wait()
        return native_json(endpoint, *args, **kwargs)

    def release_after_reload(frame):
        if (
            answer_ready.is_set()
            and frame == page.main_frame
            and urlsplit(frame.url).path == document_path
        ):
            reload_committed.set()
            release_answer.set()

    monkeypatch.setattr(http_model.PageEndpoint, "json_body", hold_first_event_answer)
    page.on("framenavigated", release_after_reload)
    try:
        panel_control(page, "blanket:accept").click()
        assert answer_ready.wait(STATED_TIMEOUT), (
            "the first event reached no server answer"
        )
        page.goto(url, wait_until="load")
        assert reload_committed.is_set(), "the replacement document did not commit"
        wait_until_ready(page)
    finally:
        release_answer.set()
    # The first trip of the new document's own cascade, which is the whole of what a
    # ledger carried across the navigation can get wrong. Waiting the answer-all out
    # instead ties this reading to how many questions the page happens to carry.
    #
    # The trip is over when that first attempt leaves `pending`, which is the outbox's
    # own list of attempts with no outcome — a failed post keeps its attempt there and
    # retries it, so an attempt that has left came back. Neither neighbouring fact says
    # that: `acked` is counted in a `finally` around the fetch, so a post that throws
    # counts one and is retried anyway, and an empty `pending` is the momentary gap
    # between the cascade's trips, which paint-to-paint sampling steps over. One
    # attempt leaving is bounded by one trip and stays true once it holds.
    sends = _traffic(page).sends
    panel_control(page, "blanket:accept").click()
    first = []

    def first_trip_home(reading):
        # Latched on the first reading that carries the press's send. `pending` is in
        # the outbox's serial order, so its head is the earliest attempt still without
        # an outcome; a head already gone by then is a trip already home.
        if not first and reading.sends > sends:
            first.append(reading.pending[0] if reading.pending else None)
        return bool(first) and first[0] not in reading.pending

    # The wait is the assertion: it names the reading it gave up on, and no fact read
    # behind it could fail once it has returned.
    _until(page, first_trip_home, "heard back the new document's first answer")


def test_arrival_reading_reports_a_deterministic_transition(browser, serve):
    url = serve(
        leaf_page(
            "arrival transition",
            '<h1 id="title">Arrival transition</h1>'
            '<p id="arrival" style="transition: color 60s linear !important">'
            "At rest.</p>",
            head="<style>#arrival.lf-arrived { color: rgb(72, 48, 24); }</style>",
        )
    )

    def start_transition(page):
        page.add_init_script(
            # The paragraph arrives when the runtime mounts the authored tree, after
            # the document has parsed, so the transition starts once it stands.
            """new MutationObserver((_, observer) => {
              const target = document.querySelector("#arrival");
              if (!target) return;
              observer.disconnect();
              getComputedStyle(target).color;
              requestAnimationFrame(() => target.classList.add("lf-arrived"));
            }).observe(document, { childList: true, subtree: true });"""
        )

    arrival = arrival_findings(primed(browser.unwatched, start_transition), url)
    assert (
        "[first visit] color transitioned on p#arrival before presentation" in arrival
    )


def test_shadow_stage_withholds_package_transitions_until_presentation(
    browser, serve, tmp_path
):
    """The shared shadow stage suppresses a package transition during arrival."""
    theme = tmp_path / "transition-theme"
    theme.mkdir()
    (theme / "widget-shadow.css").write_text(
        ":host(lf-staged) details { transition: color 60s linear; }\n"
    )
    page = browser.new_page()
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(
        serve(
            leaf_page(
                "Staged disclosure",
                '<h1 id="t">Staged disclosure</h1><lf-staged id="staged"><details>'
                "<summary>More</summary><p>Held words.</p></details></lf-staged>",
            ),
            packages=(*EXAMPLE_PACKAGES, "./transition-theme"),
            layer_registry={
                "lf-staged": {
                    "description": "A widget that stages its children as it connects.",
                    "attributes": {"required": ["id"]},
                    "content": "markup",
                    "shadow": True,
                    "example": '<lf-staged id="example"><p>Words.</p></lf-staged>',
                }
            },
            layer_widgets={
                "lf-staged.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';

const Stage = Mount.make(
  'test/GateStaged',
  { args: {} },
  (host) =>
    Effect.sync(() => {
      shadowStage(host, [...host.childNodes]);
      return Component.noop;
    }),
);

const Staged = Html.component({
  name: 'GateStaged',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(Stage({})).children(drawAuthored(h, h.props.children ?? []))),
});

export default defineWidget('lf-staged', Staged);
"""
            },
        ),
        wait_until="load",
    )
    render_probes_model.wait_for_probe(page, "upgraded")
    assert held, "the state read completed before the shadow guard was observed"
    assert page.locator("body").get_attribute("data-lf-presented") is None
    transition = """() => getComputedStyle(document.querySelector("#staged")
          .shadowRoot.querySelector("details")).transitionProperty"""
    assert page.evaluate(transition) == "none"

    held.pop().continue_()
    page.unroute("**/api/state*")
    wait_until_ready(page)
    assert page.evaluate(transition) == "color"


def test_page_navigation_classifies_only_its_resize_notices(browser, serve):
    first_load_only = (
        """addEventListener('DOMContentLoaded', () => {
      const seen = Number(sessionStorage.getItem('lf-test-resize-loads') || 0);
      sessionStorage.setItem('lf-test-resize-loads', String(seen + 1));
      if (seen === 0) """
        + RESIZE_LOOP_EVENT
        + """
    });"""
    )
    page = open_page(browser, serve(LONG_PAGE), init_script=first_load_only)

    page.evaluate(RESIZE_LOOP_EVENT)
    errors = take_browser_errors(page)
    assert [(e.code, e.values) for e in errors] == [
        (
            "resize-loop",
            {"text": "ResizeObserver loop completed with undelivered notifications."},
        )
    ], "a notice after the classified navigation was hidden too"


def test_a_navigation_made_again_to_confirm_a_notice_counts_its_problems_once(
    browser, serve
):
    """A navigation that raised a ResizeObserver notice is made again to confirm it, and
    what the page raises on both loads, as a widget's refusal, stands once, beside what
    only the first load raised."""
    first_load_notices = (
        """addEventListener('DOMContentLoaded', () => {
      const seen = Number(sessionStorage.getItem('lf-test-resize-loads') || 0);
      sessionStorage.setItem('lf-test-resize-loads', String(seen + 1));
      console.error('raised on every load');
      if (seen === 0) {
        console.error('raised on the first load');
        """
        + RESIZE_LOOP_EVENT
        + """
      }
    });"""
    )
    page = open_page(browser, serve(LONG_PAGE), init_script=first_load_notices)

    errors = take_browser_errors(page)
    assert sorted(e.values.get("text") for e in errors) == [
        "raised on every load",
        "raised on the first load",
    ]


def test_page_navigation_reports_a_recurring_resize_notice(browser, serve):
    every_load = (
        "addEventListener('DOMContentLoaded', () => {" + RESIZE_LOOP_EVENT + "});"
    )
    page = open_page(browser, serve(LONG_PAGE), init_script=every_load)

    errors = take_browser_errors(page)
    assert [(e.code, e.values.get("confirmation")) for e in errors] == [
        ("resize-loop", "recurred")
    ]


# A widget with a recorded value, whose drawing throws once its state is set again as
# an equal copy, as the render check's replay sets it (render-probes/replay.js).
REPLAY_THROWS = {
    "lf-replay-throws": {
        "description": "A widget that throws when its state is set again.",
        "attributes": {
            "properties": {"state": {"enum": ["idle", "working"]}},
            "required": ["id", "state"],
        },
        "content": "empty",
        "verbs": {
            "state": {
                "writer": "agent",
                "unit": "widget",
                "text": True,
                "record": {"kind": "value", "attr": "state"},
            }
        },
    }
}
REPLAY_THROWS_MODULE = """import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps, drawRoot } from "/runtime/effect-widget.js";

let first;
function replayProjection(state) {
  if (first === undefined) first = state;
  else if (state !== first) throw new TypeError("replay rejected");
  return String(state?.state?.value ?? "none");
}

const ReplayThrows = Html.component({
  name: "ReplayThrows",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.output.children(replayProjection(h.props.state)))),
});

export default defineWidget("lf-replay-throws", ReplayThrows);"""


def test_replay_findings_keep_the_throw_site(browser, serve):
    """A widget whose drawing throws on the gate's replay fails in its seat, and the
    problem the gate reads keeps the widget's own exception and where it was thrown."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Replay throws",
                '<lf-replay-throws id="w" state="idle"></lf-replay-throws>',
            ),
            layer_registry=REPLAY_THROWS,
            layer_widgets={"lf-replay-throws.js": REPLAY_THROWS_MODULE},
        ),
    )
    expect(page.locator("#w")).to_have_attribute("data-lf-rendered", "")
    render_probes_model.evaluate_probe(page, "replayStates")
    render_probes_model.wait_for_probe(page, "replayDrawn")
    expect(page.locator("#w")).to_have_attribute("data-lf-failed", "")
    [error] = consume_browser_errors(page, "replay rejected")
    text = error.values["text"]
    assert 'File "' not in text, text
    assert "TypeError: replay rejected" in text, text
    assert "replayProjection" in text, text


def test_diagrams_preserve_late_state_labels_and_sequence_titles(browser, serve):
    """Both sources keep their words, where a draw can succeed while silently dropping
    them."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "diagram semantics",
                """
<h1 id="title">Diagram semantics</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; A
  A --&gt; B
  state "Preparing order" as A
  state A {
    Fetch --&gt; Build
  }
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  title Order handshake
  loop Retry
    User-&gt;&gt;Server: Submit order
  end
  Note right of Server: Checks order
</pre></lf-diagram>
<lf-diagram id="relationships"><pre>
erDiagram
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="identities"><pre>
flowchart TD
  123[Start] --&gt; Ω[Done]
</pre></lf-diagram>
""",
            )
        ),
    )
    expect(page.locator("#life svg")).to_contain_text("Preparing order")
    expect(page.locator("#exchange svg")).to_contain_text("Order handshake")
    assert set(
        page.locator("#life").evaluate("e => e.lfParts.read().map(part => part.id)")
    ) == {
        "node:A",
        "node:B",
        "node:Fetch",
        "node:Build",
    }
    assert page.locator("#exchange").evaluate(
        "e => e.lfParts.read().map(part => part.id)"
    ) == [
        "node:User",
        "node:Server",
    ]

    svg = page.locator("#exchange svg").element_handle()
    for scheme in ("dark", "light"):
        page.emulate_media(color_scheme=scheme)
        paint = page.locator("#exchange svg").evaluate("""svg => {
          const paper = getComputedStyle(document.body).backgroundColor;
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d', {willReadFrequently: true});
          const luminance = color => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
              .map(c => c / 255)
              .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
              .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
          };
          return [...document.querySelectorAll('#exchange svg text, #exchange svg tspan, #relationships svg text, #relationships svg tspan')]
            .filter(e => !e.children.length && e.textContent.trim())
            .map(e => {
              const fill = getComputedStyle(e).fill;
              const background = luminance(paper);
              const text = luminance(fill);
              const contrast = (Math.max(background, text) + 0.05)
                / (Math.min(background, text) + 0.05);
              return {text: e.textContent, fill, contrast};
            });
        }""")
        assert {p["text"] for p in paint} >= {
            "User",
            "Server",
            "[Retry]",
            "Checks order",
            "runs",
        }, paint
        assert all(p["contrast"] >= 4.5 for p in paint), (scheme, paint)
        assert svg.evaluate("e => e === document.querySelector('#exchange svg')")

    assert page.locator("#identities").evaluate(
        "e => e.lfParts.read().map(part => part.id)"
    ) == [
        "node:123",
        "node:%CE%A9",
    ]


DIAGRAM_FAMILIES = {
    "pie": 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
    "gantt": "gantt\n  dateFormat YYYY-MM-DD\n  tickInterval 2day\n  section Build\n  Draft :a1, 2026-01-01, 3d\n  Review :after a1, 2d",
    # A box whose id is several words can never be a part, and still has to draw.
    "mindmap": "mindmap\n  root((Leaf))\n    Big idea\n    Threads",
    "er-quoted-name": 'erDiagram\n  "Line Item" ||--o{ ORDER : in',
    "timeline": "timeline\n  2025 : Draft\n  2026 : Ship",
    "journey": "journey\n  title Review\n  section Read\n    Open page: 5: User",
    "quadrant": "quadrantChart\n  x-axis Low --&gt; High\n  y-axis Low --&gt; High\n  A: [0.3, 0.6]",
    "git-graph": "gitGraph\n  commit\n  branch fix\n  commit\n  checkout main\n  merge fix",
    "architecture": "architecture-beta\n  service api(server)[API]\n  service db(database)[DB]\n  api:R --&gt; L:db",
    "radar": "radar-beta\n  axis a, b, c\n  curve one{1, 2, 3}",
}


def _author_callout_writing_an_undeclared_attribute(tmp_path):
    """A callout whose module writes an attribute its declaration doesn't name, which
    the gate reads only once the page has replayed its state (`undeclared-attr`)."""
    add_test_widget(tmp_path / ".leaf", "lf-callout", upgrade=True)
    module = tmp_path / ".leaf" / "widgets" / "lf-callout.js"
    module.write_text(
        'import { Html, Schema } from "/vendor/effect-ui.js";\n'
        'import { defineWidget, drawAuthored, drawRoot, widgetProps } from "/runtime/effect-widget.js";\n'
        "const Callout = Html.component({\n"
        '  name: "CalloutMood",\n'
        "  props: Schema.Struct(widgetProps),\n"
        "  model: Schema.Null,\n"
        "  message: Schema.Never,\n"
        "}).make({\n"
        "  init: () => null,\n"
        "  update: {},\n"
        "  view: (h) =>\n"
        "    drawRoot(h, (root) =>\n"
        '      root.attr("mood", "unsettled").children(drawAuthored(h, h.props.children ?? [])),\n'
        "    ),\n"
        "});\n"
        'export default defineWidget("lf-callout", Callout);\n'
    )


@pytest.mark.parametrize(
    ("failed_stage", "expects_projection"),
    [
        ("pageSettled", True),
        ("arrived", True),
        ("presented", False),
        ("log", False),
    ],
)
def test_only_a_final_settling_failure_keeps_projection_findings(
    browser, serve, tmp_path, monkeypatch, failed_stage, expects_projection
):
    monkeypatch.chdir(tmp_path)
    _author_callout_writing_an_undeclared_attribute(tmp_path)
    if failed_stage == "pageSettled":
        probe = render_check_model.wait_for_probe

        def moving(page, name, *args, **kwargs):
            if name == "pageSettled":
                raise PlaywrightTimeout("held moving")
            return probe(page, name, *args, **kwargs)

        monkeypatch.setattr(render_check_model, "wait_for_probe", moving)
    else:
        ready = render_check_model.wait_until_ready

        def unready(page, *args, through=None, **kwargs):
            # The page upgrades, and then stops at the stage held.
            if through == "upgraded":
                return ready(page, *args, through=through, **kwargs)
            raise render_probes_model.PageNotReady(failed_stage, f"held {failed_stage}")

        monkeypatch.setattr(render_check_model, "wait_until_ready", unready)

    failures, _notices, completed = render_check_model._render_page(
        browser,
        serve(CUSTOM_WIDGET_PAGE, packages=(*EXAMPLE_PACKAGES, "./.leaf")),
        {"width": 1200, "height": 900},
        3_000,
        [],
    )

    assert completed is True
    codes = {failure.code for failure in failures}
    assert ("undeclared-attr" in codes) is expects_projection
    assert ("never-settled" in codes) is (failed_stage == "pageSettled")


def test_a_page_whose_rendering_never_settles_is_read_no_further(
    browser, serve, tmp_path, monkeypatch
):
    """Every reading after readiness waits for the page's rendering to settle, so a
    page whose rendering never does fails on the stage it never reached, rather than
    on the first reading's own wait running out."""
    monkeypatch.chdir(tmp_path)
    _author_callout_writing_an_undeclared_attribute(tmp_path)
    ready = render_check_model.wait_until_ready

    def unready(page, *args, through=None, **kwargs):
        if through == "upgraded":
            return ready(page, *args, through=through, **kwargs)
        raise render_probes_model.PageNotReady("rendering", "held rendering")

    monkeypatch.setattr(render_check_model, "wait_until_ready", unready)

    failures, _notices, completed = render_check_model._render_page(
        browser,
        serve(CUSTOM_WIDGET_PAGE, packages=(*EXAMPLE_PACKAGES, "./.leaf")),
        {"width": 1200, "height": 900},
        3_000,
        [],
    )

    assert completed is False
    assert [(f.code, f.values) for f in failures] == [
        ("not-ready", {"stage": "rendering", "error": "held rendering"})
    ]


@pytest.mark.parametrize("draws", [False, True], ids=["still", "drawing"])
def test_the_reading_takes_two_looks_a_frame_apart(browser, serve, draws):
    """A page script that runs on the browser's own animation frames, which the page's
    counted rendering doesn't see, can still be drawing once the rendering is quiet,
    nothing moves and no widget is busy. The reading looks at the page twice, a frame
    apart: a loop that changes nothing reads clean, and one that rewrites the heading's
    words each frame is named, since a finding may describe a drawing still under
    way."""
    paint = "let n = 0; const paint = () => {"
    paint += " heading.textContent = `Long ${++n}`;" if draws else ""
    paint += " requestAnimationFrame(paint); }; requestAnimationFrame(paint);"
    url = serve(
        LONG_PAGE.replace(
            "</head>",
            '<script>const heading = document.getElementById("t");'
            f"{paint}</script></head>",
        )
    )

    found, _notices, completed = render_check_model._render_page(
        browser, url, {"width": 1200, "height": 900}, 30_000, []
    )

    assert completed is True
    drawing = [finding for finding in found if finding.code == "still-drawing"]
    assert [finding.values["changed"] for finding in drawing] == (
        [["<h1 id=t>"]] if draws else []
    )


def test_a_transition_on_a_hidden_control_leaves_the_page_settled(
    firefox_browser, serve
):
    """A scheme switch starts the colour transitions of controls inside a closed
    disclosure too. Firefox never runs them while the disclosure stays closed, and they
    move no box, so the page settles; reading them as motion held `leaf-dev probe
    --browser firefox` on live-progress until its 120 s limit."""
    page = open_page(
        firefox_browser,
        serve(
            leaf_page(
                "a transition in a closed disclosure",
                "<h1>Settles</h1><details><summary>More</summary>"
                '<input id="hidden-field" style="transition: color 150ms; '
                'color: var(--lf-ink)"></details>',
            )
        ),
    )
    page.emulate_media(color_scheme="dark")
    assert page.evaluate(
        "() => document.getElementById('hidden-field').getAnimations().length"
    )
    render_probes_model.wait_for_probe(page, "pageSettled")


def test_a_scroll_driven_animation_leaves_the_page_settled(firefox_browser, serve):
    """A view-timeline animation moves only while something scrolls, as a margin
    card's message heads do. Firefox 159 gives one a finite end in time, and reading it
    as motion held `leaf-dev probe --browser firefox` until its 120 s limit on every
    page showing a margin card."""
    page = open_page(
        firefox_browser,
        serve(
            leaf_page(
                "a scroll-driven animation",
                "<h1>Settles</h1><p id='rising'>Rises as the page scrolls.</p>",
                head="<style>@keyframes rise { to { translate: 0 -4px; } }"
                " #rising { animation: rise linear both;"
                " animation-timeline: view(); }</style>",
            )
        ),
    )
    assert (
        page.evaluate(
            "() => document.getElementById('rising').getAnimations()[0].playState"
        )
        == "running"
    )
    render_probes_model.wait_for_probe(page, "pageSettled")


def test_the_state_wait_follows_a_source_rewritten_under_it(browser, serve):
    """Any process may rewrite a source, so the answer the gate took can name a
    reading the page has already moved past. A reading is a digest with no order;
    the page presenting an answer the server took later has caught up."""
    url = serve(
        leaf_page(
            "moving source",
            '<h1>Notes</h1><lf-text-document id="notes" source="notes">'
            "</lf-text-document>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "notes", "First.\n")
    page = open_page(browser, url)
    held = render_check_scheme.served(page, url, "/api/state").json()
    page_data_model.cmd_data_set(serve.page_dir, "notes", "Second.\n")
    expect(page.locator("#notes code")).to_have_text("Second.\n")
    expect(page.locator("body")).not_to_have_attribute(
        "data-lf-reading", held["reading"]
    )
    wait_until_ready(page, held)


def test_a_pane_compares_its_words_without_its_opaque_children_rendered_data(
    browser, serve
):
    source = leaf_page(
        "Patch reading",
        '<lf-pane id="files" label="Files"><header>Changed files</header>'
        '<lf-file-tree id="tree" for="patch"></lf-file-tree></lf-pane>'
        '<lf-pane id="code" label="Code"><header>Patch</header>'
        '<div><svg id="drawing" viewBox="0 0 240 40"><text x="0" y="24">'
        "UNCHANGED DRAWING</text></svg>"
        '<lf-diff id="patch" view="file"><pre>'
        "diff --git a/config.txt b/config.txt\n"
        "--- a/config.txt\n+++ b/config.txt\n@@ -1 +1 @@\n-old\n+new\n"
        "</pre></lf-diff></div><footer>Tests not run</footer></lf-pane>",
    )
    page = open_page(browser, live_url(serve(source, packages=("diff", "file-tree"))))
    # The pane's prose, without its opaque children's rendered data, owns what its
    # change's card says of a revision.
    stamp_page(
        serve.page_dir,
        source.replace(">Patch</header>", ">xxx  </header>").replace(
            ">Tests not run</footer>", ">  yyy</footer>"
        ),
        "Approve patch",
    )
    wait_for_revision(page, 2)
    compare_with(page, 1)
    change = page.locator('[data-lf-margin-for="code"] [data-lf-kinds~="change"]')
    change.click()
    card = page.locator("#lf-change-card")
    expect(card.locator("del")).to_have_text("Patch Tests not run")
    expect(card.locator("ins")).to_have_text(re.compile(r"^\s*xxx\s+yyy\s*$"))
    expect(card).not_to_contain_text("diff --git")
    expect(card).not_to_contain_text("UNCHANGED DRAWING")
    change.click()
    expect(card).to_have_count(0)
    expect(page.locator("#code > header")).to_have_text("xxx")


def test_the_state_wait_follows_a_source_back_to_the_version_the_page_shows(
    browser, serve
):
    """A source can move away and back between the gate's read and the page's. The page
    never sees the version the gate holds, and the reading it does see changes nothing
    it shows, yet it is a reading the server took later, so the page has caught up."""
    url = serve(
        leaf_page(
            "returning source",
            '<h1>Notes</h1><lf-text-document id="notes" source="notes">'
            "</lf-text-document>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "notes", "First.\n")
    page = open_page(browser, url)
    reads = []
    page.route("**/api/state*", lambda route: reads.append(route))
    page_data_model.cmd_data_set(serve.page_dir, "notes", "Second.\n")
    held = render_check_scheme.served(page, url, "/api/state").json()
    page_data_model.cmd_data_set(serve.page_dir, "notes", "First.\n")
    for read in reads:
        read.continue_()
    page.unroute("**/api/state*")
    wait_until_ready(page, held)
    expect(page.locator("#notes code")).to_have_text("First.\n")


def test_the_state_wait_covers_a_status_that_moves_neither_log_nor_data(browser, serve):
    """A declared status and a live watcher are part of what the server holds and of
    what the page shows, though neither appends to the log or rewrites a source. A page
    caught up with the answer that carries them already shows them, with no retry left
    to the reader."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url)
    write_handover(serve.page_dir)
    claim = service_model.page_claim(serve.page_dir)
    lease_path = leases_model.waiter_lease_path(
        serve.page_dir, claim["id"] if claim else None
    )
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    try:
        held = render_check_scheme.served(page, url, "/api/state").json()
        wait_until_ready(page, held, through="state")
        # The leaf names the agent's status.
        assert "awaits" in page.locator(".lf-fp-leaf").get_attribute("aria-label")
    finally:
        leases_model.release_lease(lease)


# The page's longest scroller, the one its reader spends the scroll in.
READING_SCROLLER = (
    "[document.scrollingElement, ...document.querySelectorAll('*')]"
    ".filter((el) => el === document.scrollingElement ||"
    " /auto|scroll/.test(getComputedStyle(el).overflowY))"
    ".sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0]"
)
# Eight small steps down and back, from a third of the way in.
SCROLL_PASS = (30,) * 8 + (-30,) * 8


def in_each_scheme(page):
    """Put the page in each colour scheme in turn, yielding the scheme once its
    colours have landed."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        # The scheme's colours land through transitions, shadow trees' included, such
        # as a search field's ground; read where they end.
        render_probes_model.evaluate_probe(page, "finishMoving")
        yield scheme


def unread_syntax(page):
    """Code tokens the page paints too faint to read, each with the colour scheme it
    was read in."""
    return [
        (scheme, Finding.read(u))
        for scheme in in_each_scheme(page)
        for u in render_probes_model.evaluate_probe(page, "unreadSyntax")
    ]


def axe_findings(page, skipped_rules=()):
    """Axe's report of the page's serious WCAG A/AA violations in each colour scheme
    that has any, read with the page's reading scroller at its top.

    Axe counts a target partly scrolled under a sticky header as obscured, and its
    sliver as a neighbour too close to the targets beside it, so a reading taken
    wherever an earlier journey left the scroll varies with that journey's timing.
    A reader scrolls such a target back into view, and at the top no sticky element
    covers the content beneath it."""
    page.evaluate(f"() => {{ {READING_SCROLLER}.scrollTop = 0; }}")
    rendered(page)
    findings = []
    for scheme in in_each_scheme(page):
        violations, report = serious_axe_violations(page, skipped_rules)
        if violations:
            findings.append(f"[{scheme}] {report}")
    return findings


def scroll_findings(page):
    """Scrolling a page writes to its DOM only where the scroll changed a state: which
    section is current, which row a key reaches. Nothing is rewritten with the value it
    already held (the browser fixture fails that on any page), and nothing is placed
    from scroll events, since what follows the scroll is laid out by the browser, which
    carries it with the scroll itself.

    Every write costs Chrome a repaint of the whole document while a highlight holds a
    range, which every page with a quoted comment does, so a write on every scroll event
    makes the scroll judder. The pass runs twice and the second is read: the first is
    where the pass's own arrivals happen, such as a margin row laid out as it comes
    into view. A page too short for the pass has nothing to read."""
    reach = page.evaluate(
        f"() => {{ const s = {READING_SCROLLER}; return s.scrollHeight - s.clientHeight; }}"
    )
    # From a third of the way in, the pass must reach its depth before the page ends.
    if reach < 1.5 * sum(step for step in SCROLL_PASS if step > 0):
        return []
    page.evaluate(
        f"reach => {{ {READING_SCROLLER}.scrollTop = Math.round(reach / 3); }}", reach
    )
    rendered(page)
    scroll_writes(page, SCROLL_PASS, READING_SCROLLER)
    return scroll_followers(
        scroll_writes(page, SCROLL_PASS, READING_SCROLLER), len(SCROLL_PASS)
    )


def rest_findings(page):
    """A page nobody touches writes nothing, asks for no frame, moves no focus, and runs
    no animation without end, in its own document or any it frames. Its clock still
    ticks, to read the server and age what it shows, and a tick that changed nothing
    writes nothing. A loop that keeps the page awake costs the reader's battery for as
    long as the tab stays open, and with a quoted comment on the page each write repaints
    the whole document.

    The reader has asked for reduced motion, which is when a page owes stillness: one who
    allows motion may be shown a page's own film playing itself (rust-sort's)."""
    return at_rest(page)


def test_rest_runs_its_timer_callbacks_before_reading(browser, serve):
    """A delayed passive write is observed with ten times the callback's CPU work."""
    work = 10
    page = still_page(browser, serve(leaf_page("Rest clock", "<p>Reading</p>")))
    page.evaluate(
        """work => {
            Object.defineProperty(window, 'lfWrites', {
                configurable: true,
                set(writes) {
                    Object.defineProperty(window, 'lfWrites', {
                        value: writes, writable: true, configurable: true
                    });
                    setTimeout(() => {
                        let total = 0;
                        for (let i = 0; i < 500000 * work; i++) total += Math.sqrt(i);
                        window.restWork = total;
                        document.body.setAttribute('data-late', 'yes');
                    }, 4000);
                }
            });
        }""",
        work,
    )
    assert any("data-late" in finding for finding in at_rest(page))


def test_rest_waits_for_contained_arrival_before_arming(browser, serve):
    source = leaf_page(
        "Contained arrival",
        '<lf-sample id="sample"><template id="content" data-sample>'
        "<p>Example</p></template></lf-sample>",
    )
    page = still_page(browser, serve(source))
    child = page.frames[1]
    wait_until_ready(child)
    child.evaluate(
        """async () => {
            const {afterPresentation} = await window.__lfWidgetApi();
            const entry = document.querySelector('script[data-lf-entry]');
            afterPresentation(() => new Promise(resolve => {
                entry.releaseArrival = () => {
                    document.body.setAttribute('data-arrived', 'yes');
                    resolve();
                };
            }));
        }"""
    )

    page.clock.run_for(1100)
    assert (
        child.evaluate(
            "() => document.querySelector('script[data-lf-entry]').lfReadiness(null)"
        )
        == "arrived"
    )
    child.evaluate(
        """() => {
            const entry = document.querySelector('script[data-lf-entry]');
            const readiness = entry.lfReadiness;
            entry.lfReadiness = (...args) => {
                entry.lfReadiness = readiness;
                queueMicrotask(entry.releaseArrival);
                return readiness(...args);
            };
        }"""
    )
    assert at_rest(page) == []
    assert child.locator("body").get_attribute("data-arrived") == "yes"


def test_reader_state_observes_behavior_without_freezing_the_dom(browser, serve):
    """The round-trip oracle detects user loss and permits equivalent markup."""
    page = browser.new_page()
    page.set_content(
        '<main><h1>Reading</h1><label>Draft <input value="kept words"></label>'
        "<button>Continue</button><button>Continue</button>"
        "<div id=scroll>Scrollable words</div>"
        "<div id=editable contenteditable=true>Editable words</div>"
        "<div hidden>Cached content</div></main>"
    )
    field = page.get_by_role("textbox", name="Draft")
    field.focus()
    field.evaluate("node => node.setSelectionRange(2, 5, 'backward')")
    first = reader_state(page)

    # Implementation-only state and an anonymous wrapper have no user effect.
    page.locator("main").evaluate(
        "node => { node.dataset.internalEpoch = 'next'; "
        "node.querySelector('h1').innerHTML = '<span>Reading</span>'; }"
    )
    assert reader_state(page) == first

    # Property state is invisible to raw HTML; selection and focus are independent
    # of accessibility. Rendered boxes catch layout without reading CSS spellings.
    for change, restore in (
        ("node.value = 'lost words'", "node.value = 'kept words'"),
        ("node.setSelectionRange(0, 0)", "node.setSelectionRange(2, 5, 'backward')"),
        ("node.disabled = true", "node.disabled = false"),
    ):
        field.evaluate(f"node => {{ {change}; }}")
        assert reader_state(page) != first, change
        field.evaluate(f"node => {{ {restore}; }}")
        field.focus()
        field.evaluate("node => node.setSelectionRange(2, 5, 'backward')")
        assert reader_state(page) == first

    button = page.get_by_role("button", name="Continue").first
    button.evaluate("node => node.tabIndex = -1")
    assert reader_state(page) != first, "losing a Tab route must be observable"
    button.evaluate("node => node.removeAttribute('tabindex')")
    assert reader_state(page) == first
    scroll = page.locator("#scroll")
    for tab_index in (-1, 0):
        scroll.evaluate("(node, value) => node.tabIndex = value", tab_index)
        assert reader_state(page) != first, "a stale scroll stop must be observable"
        scroll.evaluate("node => node.removeAttribute('tabindex')")
        assert reader_state(page) == first

    editable = page.locator("#editable")
    editable.evaluate("node => node.removeAttribute('contenteditable')")
    assert reader_state(page) != first, "losing an editing route must be observable"
    editable.evaluate("node => node.setAttribute('contenteditable', 'true')")
    assert reader_state(page) == first

    button.focus()
    assert reader_state(page) != first, "focus loss must be observable"
    on_button = reader_state(page)
    page.get_by_role("button", name="Continue").last.focus()
    assert reader_state(page) != on_button, "same-name controls have different focus"
    field.focus()
    field.evaluate("node => node.setSelectionRange(2, 5, 'backward')")
    page.locator("main").evaluate("node => node.style.paddingLeft = '20px'")
    assert reader_state(page) != first, "layout history must be observable"

    # A labeled native editable can omit its words from accessibility's reading.
    # Its text and native Selection still matter, independently of focus.
    page.set_content(
        '<button>Continue</button><div contenteditable role="textbox" '
        'aria-label="Editable draft">kept words</div>'
    )
    editable = page.get_by_role("textbox", name="Editable draft")
    button = page.get_by_role("button", name="Continue")
    button.focus()
    page.evaluate("() => getSelection().removeAllRanges()")
    before = reader_state(page)
    editable.evaluate("node => node.textContent = 'lost words'")
    assert reader_state(page) != before, "editable source loss alone must be observable"
    editable.evaluate("node => node.textContent = 'kept words'")
    assert reader_state(page) == before
    editable.evaluate("node => node.innerHTML = '<span>kept words</span>'")
    assert reader_state(page) == before, "an editable wrapper has no user effect"

    select_words = (
        "(node, [anchor, focus]) => { const text = node.querySelector('span').firstChild; "
        "getSelection().setBaseAndExtent(text, anchor, text, focus); }"
    )
    editable.evaluate(select_words, [5, 2])
    before = reader_state(page)
    editable.evaluate(select_words, [0, 0])
    assert reader_state(page) != before, "editable selection loss must be observable"
    editable.evaluate(select_words, [5, 2])
    assert reader_state(page) == before
    editable.evaluate("node => node.innerHTML = '<span><span>kept words</span></span>'")
    editable.evaluate(
        "node => { const text = node.querySelector('span span').firstChild; "
        "getSelection().setBaseAndExtent(text, 5, text, 2); }"
    )
    assert reader_state(page) == before, (
        "selection coordinates must survive equivalent wrappers"
    )

    for text_offset, element_offset in ((0, 0), (10, 1)):
        editable.evaluate(
            "(node, offset) => getSelection().collapse(node.querySelector('span span').firstChild, offset)",
            text_offset,
        )
        text_endpoint = reader_state(page)
        editable.evaluate(
            "(node, offset) => getSelection().collapse(node, offset)", element_offset
        )
        assert reader_state(page) == text_endpoint, (
            "equivalent element and text endpoints must have the same caret reading"
        )
    editable.evaluate(
        "node => { const text = node.querySelector('span span').firstChild; "
        "getSelection().setBaseAndExtent(text, 5, text, 2); }"
    )

    button.focus()
    assert page.evaluate("() => getSelection().toString()") == "pt "
    before = reader_state(page)
    editable.evaluate(
        "node => { const text = node.querySelector('span span').firstChild; "
        "text.data = 'lost words'; getSelection().setBaseAndExtent(text, 5, text, 2); }"
    )
    button.focus()
    assert reader_state(page) != before, (
        "an unfocused editable source loss must be observable"
    )
    editable.evaluate(
        "node => { const text = node.querySelector('span span').firstChild; "
        "text.data = 'kept words'; getSelection().setBaseAndExtent(text, 5, text, 2); }"
    )
    button.focus()
    assert reader_state(page) == before
    page.evaluate("() => getSelection().collapseToStart()")
    button.focus()
    assert reader_state(page) != before, (
        "an unfocused editable caret loss must be observable"
    )

    page.set_content(
        '<div contenteditable role="textbox" aria-label="Multiline draft">'
        "first<br>second</div>"
    )
    editable = page.get_by_role("textbox", name="Multiline draft")
    editable.focus()
    editable.evaluate("node => getSelection().collapse(node, 1)")
    before = reader_state(page)
    editable.evaluate("node => getSelection().collapse(node, 2)")
    assert reader_state(page) != before, (
        "a caret crossing an explicit break must be observable"
    )
    after = reader_state(page)
    editable.evaluate(
        "node => { node.innerHTML = '<span>first</span><br><span>second</span>'; "
        "getSelection().collapse(node, 2); }"
    )
    assert reader_state(page) == after, (
        "linebreak offsets must permit equivalent wrappers"
    )
    editable.evaluate("node => getSelection().collapse(node, 1)")
    assert reader_state(page) == before

    editable.evaluate("node => node.innerHTML = 'first<br><br><br>second'")
    editable.evaluate("node => getSelection().collapse(node, 2)")
    before = reader_state(page)
    editable.evaluate("node => getSelection().collapse(node, 3)")
    assert reader_state(page) != before, (
        "a caret crossing an empty line must be observable"
    )

    page.set_content(
        '<div contenteditable role="textbox" aria-label="Multiline draft">'
        "<div>first</div><div>second</div></div>"
    )
    editable = page.get_by_role("textbox", name="Multiline draft")
    editable.focus()
    editable.evaluate("node => getSelection().collapse(node.firstChild.firstChild, 5)")
    before = reader_state(page)
    editable.evaluate("node => getSelection().collapse(node.lastChild.firstChild, 0)")
    assert reader_state(page) != before, (
        "a caret crossing a block line must be observable"
    )
    after = reader_state(page)
    editable.evaluate(
        "node => { node.firstChild.innerHTML = '<span>first</span>'; "
        "node.lastChild.innerHTML = '<span>second</span>'; "
        "getSelection().collapse(node.lastChild.firstChild.firstChild, 0); }"
    )
    assert reader_state(page) == after, "caret geometry must permit equivalent wrappers"
    editable.evaluate(
        "node => getSelection().collapse(node.firstChild.firstChild.firstChild, 5)"
    )
    assert reader_state(page) == before

    # A real closed-root editor exposes its source through its public field API,
    # even while focus is elsewhere and accessibility only reports the host.
    page.goto(
        serve(
            leaf_page(
                "Reader state",
                '<button>Continue</button><leaf-text aria-label="Draft" '
                'style="display:block;width:400px;height:70px"></leaf-text>',
            )
        )
    )
    wait_until_ready(page)
    draft = page.locator('leaf-text[aria-label="Draft"]')
    draft.evaluate(
        "field => { field.value = 'kept words'; field.setSelectionRange(2, 5, 'backward'); }"
    )
    page.get_by_role("button", name="Continue", exact=True).focus()

    # This arm probes the field reading. The served Leaf page may finish placing
    # unrelated chrome while these property-only changes are made, and the panel's own
    # field is read too, unchanged throughout, so it is set aside.
    def fields():
        return [line for line in reader_state(page) if line.startswith("field: ")]

    panel = [line for line in fields() if '"kept words"' not in line]

    def draft_reading():
        return [line for line in fields() if line not in panel]

    before = draft_reading()
    assert len(before) == 1
    draft.evaluate(
        "field => { field.value = 'lost words'; field.setSelectionRange(2, 5, 'backward'); }"
    )
    assert draft_reading() != before, "an unfocused draft loss must be observable"
    draft.evaluate(
        "field => { field.value = 'kept words'; field.setSelectionRange(2, 5, 'backward'); }"
    )
    assert draft_reading() == before
    draft.evaluate("field => field.setSelectionRange(0, 0)")
    assert draft_reading() != before, "an unfocused caret loss must be observable"
    draft.evaluate("field => field.setSelectionRange(2, 5, 'backward')")
    assert draft_reading() == before


# Each surface a page-level key opens, by the keys that open it from the page, and the
# control that shows the page has one to open: a page with no thread has no card. Escape
# unwinds any of them to the page (dom/keyboard/AGENTS.md); the ones Go-to opens take the
# most presses. A new surface joins by its keys.
#


def has_open_thread(page):
    """Whether the page has a thread to open: its reading holds an open thread."""
    return bool(thread_counts.open_thread_count(page))


# Where the focus stands in a thread, by the runtime's own selectors
# (records/thread/selectors.js): "reply" in that thread's reply field, "card" elsewhere in it,
# or null outside every thread or where the user sees none of the focused node. Seeing
# it takes both what the browser draws, which `checkVisibility` reads through every
# ancestor's display, visibility and opacity, and where it is drawn, which `seenRect`
# (dom/geometry.js) holds to the viewport, every clip and the chrome, as
# readings/anchor-resolution.js composes the two for a passage.
IN_THREAD = """async () => {
  const {THREAD, SAY_BOX} = await window.__lfCheckApi();
  const {focused, readAtom} = await window.__lfCheckApi();
  const {closestAcross} = await import("/runtime/lib/shadow-tree.js");
  const {seenRect} = await window.__lfCheckApi();
  const at = focused(readAtom);
  const thread = at && closestAcross(at, THREAD);
  const drawn = at?.checkVisibility({opacityProperty: true, visibilityProperty: true});
  if (!thread || !drawn || !seenRect(at, new Map())) return null;
  return [...thread.querySelectorAll(SAY_BOX)].includes(at) ? 'reply' : 'card';
}"""
SURFACES = {
    "anchored comment box": (["c"], None),
    "select mode": (["s"], None),
    "page search": (["/"], None),
    "go-to": (["g"], None),
    "thread card": (["t"], has_open_thread),
    "threads view": (["g", "Shift+t"], None),
    "on me view": (["g", "Shift+m"], None),
    "page map": (["g", "Shift+p"], None),
    "versions menu": (["g", "Shift+v"], None),
    "draw mode": (["w"], None),
    "design mode": (["l"], None),
    "command reference": (["?"], None),
}
# A surface whose keys change the page even where it fails to open, as `t` announces
# its walk, is open only where this reading finds it.
SHOWN = {"thread card": lambda page: page.evaluate(IN_THREAD) is not None}
UNWIND = 3
# Round trips after the first that a leak reading takes, since the first may build what
# the surface keeps for next time: three, so a count that climbs on each of them is a
# leak rather than a late build. With two, CI read the feature gallery's command
# reference at 53,317, 53,352 and 53,353 nodes, a build finishing, as a leak.
LEAK_TRIPS = 3


def surface_findings(page, *, leaks=False):
    """Opening a surface from the page and closing it again returns the page the first
    round trip left. The first trip may build what the surface keeps for next time and
    leave what it changed on purpose, such as threads read or the last announcement; a
    later trip that leaves more is leaving something behind. Later trips preserve
    accessible content, control values, focus, caret, and layout.

    With `leaks`, each surface takes `LEAK_TRIPS` later trips, and a count of DOM nodes
    or listeners, invisible markers and detached cached nodes included, that climbs on
    every trip is a leak. The surfaces are the layer's own, so a leak shows on any page
    that offers them, and one page reads it (`test_closing_a_surface_leaks_nothing`).

    Each surface the page offers must open, so a key that stopped opening one fails
    here rather than passing for having left nothing behind. The keys start from the
    page, where a page's own script may have left the focus inside a sample.

    Nothing happens between one trip's close and the next trip's keys, so the reading
    a trip closes on is the next trip's starting point; only a surface's first trip
    reads whether it opened."""
    # Whether the page offers each surface, read before the round trips start.
    offered = {
        surface: not door
        or (door(page) if callable(door) else page.locator(door).first.is_visible())
        for surface, (_, door) in SURFACES.items()
    }
    left_alone(page)

    def press(keys):
        for key in keys:
            page.keyboard.press(key)
            rendered(page)

    def unwind():
        for _ in range(UNWIND):
            page.keyboard.press("Escape")
            rendered(page)
        return reader_state(page)

    def settled_state(reading):
        # The live region retains the last spoken command. A panel can mark a
        # message read after Go-to announces its routes, so its next announcement
        # correctly has different words even though the closed page is unchanged.
        # The announcement is still part of the opening check above.
        # The page's snapshot nests the region's lines deeper than its own does, so
        # they match without their indentation.
        stable = reading.copy()
        for line in page.locator(".lf-live").aria_snapshot(boxes=True).splitlines():
            said = next((kept for kept in stable if kept.strip() == line.strip()), None)
            if said is not None:
                stable.remove(said)
        return stable

    findings = []
    left = reader_state(page)
    for surface, (keys, _) in SURFACES.items():
        if not offered[surface]:
            continue
        press(keys)
        opened = reader_state(page) != left and SHOWN.get(surface, lambda _: True)(page)
        first = settled_state(left := unwind())
        if not opened:
            findings.append(f"{'+'.join(keys)} opened no {surface}")
            continue
        trips = [live_counts(page)] if leaks else []
        for _ in range(LEAK_TRIPS if leaks else 1):
            press(keys)
            left = unwind()
            if leaks:
                trips.append(live_counts(page))
            if changes := state_changes(first, settled_state(left)):
                findings.append(
                    f"the {surface} closed again leaving\n" + "\n".join(changes[:12])
                )
                break
        if len(trips) == LEAK_TRIPS + 1:
            for what in trips[0]:
                held = [trip[what] for trip in trips]
                if all(later > earlier for earlier, later in itertools.pairwise(held)):
                    findings.append(
                        f"the {surface} leaks {what}: {held} after each round trip"
                    )
    return findings


# From the widest window the corpus is read at down to a phone's, crossing every
# breakpoint between them; a state that outlives its width is still there at the next
# step back.
RESIZE_PATH = (*range(1200, 439, -160), 440)


def resize_findings(page, path):
    """What a page says at a width depends on the width, not on the widths it passed
    through: a page taken through a resize and back says at each width on the way back
    what it said there on the way out, including accessible controls and their layout,
    after asking the document and every reading region to scroll to their start.
    Resize continuity can move each region's viewpoint independently; this journey
    resets those inputs after the resize has rendered and compares their actual
    positions too, since native scroll snapping can settle away from zero.
    Both ends are tried: a state written on the way down and one written on the
    way up are cleared by different widths, so each journey runs on a page opened at
    the end it starts from. Work a width brings near the window, such as a live
    sample's page, stays started at every other, so the journey starts it all first.

    Unlike a scroll, a resize lays the whole page out again and repaints it, so what it
    writes at each step costs nothing beside that; a write that restates what stood is
    failed wherever it happens (`write_watch.js`)."""
    assert page.viewport_size["width"] == path[0]

    def at_width(width):
        resized(page, width, 900)
        rendered(page)
        page.evaluate(
            """async () => {
            const {readingRegions} = await window.__lfCheckApi();
            const boxes = new Set([document.scrollingElement, ...readingRegions().map(region => region.body)]);
            for (const box of boxes) box.scrollTo({left: 0, top: 0, behavior: 'instant'});
        }"""
        )
        rendered(page)
        positions = page.evaluate(
            """async () => {
            const {readingRegions} = await window.__lfCheckApi();
            const position = box => [box.scrollLeft, box.scrollTop];
            return Object.fromEntries([
                ['$page', position(document.scrollingElement)],
                ...readingRegions().map(region => [region.id, position(region.body)]),
            ]);
        }"""
        )
        return [
            *reader_state(page),
            "scroll positions: " + json.dumps(positions, sort_keys=True),
        ]

    left_alone(page)
    render_probes_model.start_near_work(page)
    # A sample can hold its child's growth while the reader sees the frame. Resizing
    # interrupts that reading and releases the held height; take the baseline after
    # that first release, so the return trip compares settled layouts at each width.
    resized(page, path[-1], 900)
    resized(page, path[0], 900)
    said = {width: at_width(width) for width in path}
    for width in path[-2::-1]:
        if changes := state_changes(said[width], at_width(width)):
            # Hand the page on at the width it opened at, as a whole journey does.
            resized(page, path[0], 900)
            return [
                f"opened at {path[0]}px, taken to {path[-1]}px and back to {width}px:\n"
                + "\n".join(changes[:12])
            ]
    return []


def untouched_resize_findings(page):
    """A page opened at its widest and scrolled by no one still shows its place, the
    words at its landing edge (readings/reading-place.js), once the window narrows to a phone's:
    continuity keeps the page's own place, and a region the narrowing carries into the
    page, as a page's own aside or a pane stacking under the one before, holds no place
    of the reader's to take the page to (features/version-continuity.js, `placeFor`). Read on a page of its
    own, since every other journey scrolls the page it reads."""
    assert page.viewport_size["width"] == RESIZE_PATH[0]
    rendered(page)
    landmark = page.evaluate_handle(
        "async () => { const api = await window.__lfCheckApi();"
        " return api.placeNode(api.capturePlace()); }"
    )
    if not landmark.evaluate("node => Boolean(node)"):
        return []
    resized(page, RESIZE_PATH[-1], 900)
    rendered(page)
    shown = landmark.evaluate(
        """node => {
        const range = document.createRange();
        range.selectNode(node);
        const {top, bottom} = range.getBoundingClientRect();
        return bottom > 0 && top < innerHeight;
    }"""
    )
    if shown:
        return []
    said = landmark.evaluate("node => node.textContent.trim().slice(0, 60)")
    scrolled = page.evaluate("() => document.scrollingElement.scrollTop")
    return [
        (
            f"opened at {RESIZE_PATH[0]}px and scrolled by no one, narrowed to "
            f"{RESIZE_PATH[-1]}px: the page scrolled to {scrolled}px, away from its "
            f"place ({said})"
        )
    ]


# The words in the field holding the focus, found through the shadow trees on the way
# to it, or null where the focus is on no field; and each field's words that the page
# draws, found the same way.
FOCUSED_WORDS = """() => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (!at?.matches('textarea, input, [contenteditable], leaf-text')) return null;
  return at.value ?? at.textContent;
}"""
SHOWN_WORDS = """() => {
  const found = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll('*')) {
      if (node.matches('textarea, input, [contenteditable], leaf-text')
          && node.checkVisibility({ visibilityProperty: true }))
        found.push(node.value ?? node.textContent);
      if (node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(document);
  return found;
}"""
# Every scroller the page holds sent to one end on both axes, remembering where each
# stood, or put back there.
SCROLL_ALL_TO = """(end) => {
  const scrolls = (el) => el === document.scrollingElement
    || /auto|scroll/.test(getComputedStyle(el).overflow);
  const scrollers = [document.scrollingElement, ...document.querySelectorAll('*')]
    .filter((el) => scrolls(el) && (el.scrollHeight > el.clientHeight + 1
      || el.scrollWidth > el.clientWidth + 1));
  window.__lfScrolledFrom = scrollers.map((el) => [el, el.scrollTop, el.scrollLeft]);
  for (const el of scrollers) {
    el.scrollTop = end === 'start' ? 0 : el.scrollHeight;
    el.scrollLeft = end === 'start' ? 0 : el.scrollWidth;
  }
}"""
SCROLL_ALL_BACK = """() => {
  for (const [el, top, left] of window.__lfScrolledFrom) {
    el.scrollTop = top;
    el.scrollLeft = left;
  }
}"""


def into_the_page(page):
    """Tab to a page control where `c` reaches Leaf's comment, by the keyboard's own
    reading, rather than the control's text or typeahead."""
    for _ in range(12):
        page.keyboard.press("Tab")
        rendered(page)
        if page.evaluate("""async () => {
            const {focused, keyReading, readAtom} = await window.__lfCheckApi();
            const {closestAcross} = await import("/runtime/lib/shadow-tree.js");
            const at = focused(readAtom);
            if (!at || !closestAcross(at, 'main')) return false;
            return (keyReading(readAtom)?.reading.bindings ?? []).some(
              ({binding, to}) => binding === 'c' && to.command === 'comment.create');
        }"""):
            return True
    return False


# Every box the user types into from the keyboard, by how they reach it: a comment on
# the item they stand at, the page's own comment, and a thread card's reply where the
# page has a thread to open. Each route takes the user from the page to where the
# box's keys apply and returns them, or nothing where the page offers no such box. A
# new box joins by its route.
TYPED_BOXES = {
    "comment on an item": lambda page: into_the_page(page) and ["c"],
    "comment on the page": lambda page: ["c"],
    "thread card reply": lambda page: has_open_thread(page) and ["t", "c"],
}
# A box another box's keys could reach instead, as `c` outside a thread opens the page's
# comment, is reached only where this reading finds the focus in it.
IN_BOX = {"thread card reply": lambda page: page.evaluate(IN_THREAD) == "reply"}


def typed_box_findings(page):
    """A box the user is typing in is still there, holding their words and the focus,
    after every scroller on the page has been sent to either end and back: scrolling is
    reading, and what the user wrote waits for them. The browser fixture fails a box
    that went away on the way even where it came back (`words_watch.js`).

    The boxes share one page. A user abandons each one before the next, deleting its
    words with keys and closing it with Escape, so it leaves no draft behind: a page
    comment's draft would otherwise come back in the next box `c` opens."""
    findings = []
    for box, route in TYPED_BOXES.items():
        left_alone(page)
        keys = route(page)
        if not keys:
            continue
        for key in keys:
            page.keyboard.press(key)
            rendered(page)
        if page.evaluate(FOCUSED_WORDS) is None or not IN_BOX.get(box, lambda _: True)(
            page
        ):
            findings.append(f"{'+'.join(keys)} put the user in no {box} to type in")
            continue
        words = f"Words for the {box}"
        page.keyboard.type(words)
        for end in ("end", "start"):
            page.evaluate(SCROLL_ALL_TO, end)
            scroll_settled(page)
            rendered(page)
            page.evaluate(SCROLL_ALL_BACK)
            scroll_settled(page)
            rendered(page)
            if words not in page.evaluate(SHOWN_WORDS):
                findings.append(f"the {box} scrolled to the {end} and back is gone")
            elif page.evaluate(FOCUSED_WORDS) != words:
                findings.append(
                    f"the {box} scrolled to the {end} and back lost the focus"
                )
            if findings:
                # Where the words went is unknown, so no later box starts clean.
                return findings
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        assert page.evaluate(FOCUSED_WORDS) == "", f"the {box} kept its words"
        for _ in range(UNWIND):
            page.keyboard.press("Escape")
            rendered(page)
    return findings


# Every widget tag declared by the base layer or a bundled package.
BUNDLED_WIDGET_TAGS = {
    tag for package in BUNDLED_PACKAGE_ROOTS for tag in own_tags(package)
}


def unshown_key_findings(page, source):
    """Each command in a widget that declares context keys the page never shows
    (`shows-context-keys`, widget_quality.py), in the page and each Leaf document it
    frames. A worked example shows one state of its widget, and a command a widget
    declares only in another, such as a multiple-choice question's Done, goes unseen
    there; the corpus holds those states."""
    local = source.with_suffix(".page")
    tags = sorted({*BUNDLED_WIDGET_TAGS, *(own_tags(local) if local.is_dir() else ())})
    findings = []
    for frame in page.frames:
        if not frame.evaluate(
            "() => !!document.querySelector('script[data-lf-entry]')"
        ):
            continue
        where = "" if frame == page.main_frame else f" in {urlsplit(frame.url).path}"
        findings += [
            f"<{command['tag']} id={command['id']!r}> {command['command']} declares "
            f"context keys and draws no key for it{where}"
            for command in render_probes_model.evaluate_probe(
                frame, "unshownContextKeys", tags
            )
        ]
    return findings


def held_scroller_findings(page, source):
    """Each box in a widget that holds its own height and scrolls inside it
    (`grows-with-content`, widget_quality.py), in the page and each Leaf document it
    frames. `package check --render` reads a widget's worked example, which carries no
    data, so a box that holds its height only once rows arrive goes unseen there; the
    corpus gives the widgets their data. A widget is one a bundled package or the page's
    own package declares. A box the page or a Layout bounds on purpose declares
    `--lf-holds-height: 1`, as a workspace's panes do. `heldScrollers` writes the page,
    so it reads a page nothing reads again."""
    local = source.with_suffix(".page")
    tags = sorted({*BUNDLED_WIDGET_TAGS, *(own_tags(local) if local.is_dir() else ())})
    findings = []
    for frame in page.frames:
        if not frame.evaluate(
            "() => !!document.querySelector('script[data-lf-entry]')"
        ):
            continue
        where = "" if frame == page.main_frame else f" in {urlsplit(frame.url).path}"
        findings += [
            f"<{box['tag']} id={box['id']!r}> {box['at']} holds {box['height']}px and "
            f"scrolls inside it{where}"
            for box in render_probes_model.evaluate_probe(frame, "heldScrollers", tags)
        ]
    return findings


def test_block_margins_follow_density_frames_and_the_column_on_one_page(
    browser, serve, subtests
):
    """Three readings of a block's margins on one page, each over its own part of it.

    Density supplies prose defaults without defeating a component's own rhythm.

    A frame trims the margin at its edge through every first or last child: a bare
    section, a boxless one, a padded grid section and an open `details` alike, with
    nothing declared on them. A `details` whose summary sits beside its content holds
    its edge, yet still trims the block flow inside its content. A padded box away from
    any frame's edge, and from the column's own items, keeps its heading's margin inside
    its inset, and the reading says to declare that box's frame.

    The reading column is block flow, so a block's first child's top margin collapses
    out through it and the block's box starts at its first line, whatever opens it: the
    focus ring, margin entry and landing Leaf places by that box stand at its text. The
    gap above stays the larger margin, the heading's. A callout keeps its own margin,
    since its frame holds its heading's margin in."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Block margins",
                """<style>@layer lf-base {
.component-line { margin: 0; }
.component-cell { padding: 3px; }
}</style>
<section>
  <p>First paragraph.</p>
  <h2 id="prose-heading">Ordinary heading</h2>
  <p id="prose-paragraph">Ordinary paragraph.</p>
  <div style="display:grid;gap:8px">
    <h2 class="component-line">Component title</h2>
    <h3 class="component-line">Component subject</h3>
    <h4 class="component-line">Component detail</h4>
    <p class="component-line">Component status</p>
    <ul class="component-line"><li class="component-line">Component item</li></ul>
    <table><tr><th class="component-cell">Label</th>
      <td class="component-cell">Value</td></tr></table>
  </div>
  <p>Last paragraph.</p>
</section>
<div id="frame" style="padding:24px;--lf-block-frame:1">
  <section id="first">
    <h2 id="opening">Opening</h2>
    <p>First section.</p>
  </section>
  <section id="middle"><h2 id="middle-heading">Middle</h2></section>
  <section id="last">
    <p id="closing">Closing.</p>
  </section>
</div>
<div id="grid-frame" style="padding:24px;--lf-block-frame:1">
  <section style="display:grid;padding:12px">
    <h2 id="grid-heading">Grid item</h2>
  </section>
</div>
<div id="contents-frame" style="padding:24px;--lf-block-frame:1">
  <section style="display:contents">
    <h2 id="contents-heading">Boxless section</h2>
  </section>
</div>
<div id="details-frame" style="padding:24px;--lf-block-frame:1">
  <details open style="padding-block:0;--lf-block-frame:0">
    <summary>Disclosure</summary>
    <ul id="details-closing"><li>Disclosed item</li></ul>
  </details>
</div>
<details open id="grid-details" style="display:grid;grid-template-columns:auto 1fr;padding:24px;--lf-block-frame:1;--lf-holds-edge:1">
  <summary>Side by side</summary>
  <ul id="grid-details-closing"><li>Disclosed item</li></ul>
</details>
<div id="group-frame" style="padding:24px;--lf-block-frame:1">
  <lf-group id="propagated-group">
    <h2>Group at a frame edge</h2>
    <section><p id="group-closing">Closing inside a nested wrapper.</p></section>
  </lf-group>
</div>
<lf-group id="framed-group" style="padding:24px;--lf-block-frame:1">
  <h2>Framed group</h2>
  <p id="framed-group-closing">Closing inside a framed group.</p>
</lf-group>
<lf-group id="mid-group">
  <h2>Unframed group</h2>
  <p id="mid-group-closing">Keeps its margin between siblings.</p>
</lf-group>
<p>Between the frames.</p>
<div>
  <p>Prose before the padded box.</p>
  <div id="padded" style="padding:12px;border:1px solid">
    <h2 id="padded-heading">Padded, undeclared</h2>
  </div>
</div>
<p>After the padded box.</p>
<p>Before.</p>
<section id="h2-led"><h2>Heading</h2><p>Body.</p></section>
<section id="h3-led"><h3>Subheading</h3><p>Body.</p></section>
<section id="eyebrow-led"><hgroup><p>Eyebrow</p><h2>Heading</h2></hgroup></section>
<div class="lf-callout" id="framed"><h2>Callout</h2><p>Body.</p></div>
<section id="prose-led"><p>Prose first.</p></section>
<section id="list-led"><ol><li>A list first.</li></ol></section>
<section id="flow"><section id="flow-led"><h2>In a flow</h2></section></section>""",
            )
        ),
    )
    with subtests.test("prose vs component layer"):
        reading = page.evaluate(
            """() => {
              const margin = node => {
                const s = getComputedStyle(node);
                return [parseFloat(s.marginBlockStart), parseFloat(s.marginBlockEnd)];
              };
              return {
                heading: margin(document.querySelector('#prose-heading')),
                paragraph: margin(document.querySelector('#prose-paragraph')),
                components: [...document.querySelectorAll('.component-line')].map(margin),
                cells: [...document.querySelectorAll('.component-cell')]
                  .map(node => getComputedStyle(node).paddingBlock),
              };
            }"""
        )
        assert reading["heading"] == [48, 12], reading
        assert reading["paragraph"] == [13, 13], reading
        assert all(margin == [0, 0] for margin in reading["components"]), reading
        assert reading["cells"] == ["3px", "3px"], reading
    with subtests.test("column blocks"):
        items = page.evaluate(
            """() => Object.fromEntries(
              ['h2-led', 'h3-led', 'eyebrow-led', 'framed', 'prose-led', 'list-led',
               'flow-led'].map(id => {
                const item = document.getElementById(id);
                const box = item.getBoundingClientRect();
                let first = item.firstElementChild;
                while (first.firstElementChild && !/^(h[1-6]|p)$/.test(first.localName))
                  first = first.firstElementChild;
                const top = first.getBoundingClientRect().top;
                const above = item.previousElementSibling?.getBoundingClientRect();
                return [id, {
                  band: top - box.top,
                  gap: above ? top - above.bottom : null,
                  margin: parseFloat(getComputedStyle(item).marginBlockStart),
                }];
              }))"""
        )
        for led in (
            "h2-led",
            "h3-led",
            "eyebrow-led",
            "prose-led",
            "list-led",
            "flow-led",
        ):
            assert items[led]["band"] == pytest.approx(0, abs=0.5), (led, items)
        assert items["h2-led"]["gap"] == pytest.approx(48, abs=0.5), items
        assert items["h3-led"]["gap"] == pytest.approx(32, abs=0.5), items
        assert items["eyebrow-led"]["gap"] == pytest.approx(48, abs=0.5), items
        assert items["framed"]["margin"] == pytest.approx(18, abs=0.5), items
    with subtests.test("frame edges"):
        for group_id in ("propagated-group", "framed-group", "mid-group"):
            expect(
                page.locator(f"#{group_id} > .lf-group-controls > .lf-group-comment")
            ).to_be_attached()
        margins = page.evaluate(
            """() => Object.fromEntries(
              ['opening', 'middle-heading', 'closing', 'grid-heading', 'contents-heading',
               'padded-heading', 'details-closing', 'grid-details-closing',
               'group-closing', 'framed-group-closing', 'mid-group-closing'].map(id => {
                const s = getComputedStyle(document.getElementById(id));
                return [id, [parseFloat(s.marginBlockStart), parseFloat(s.marginBlockEnd)]];
              }))"""
        )
        assert margins["opening"][0] == 0
        assert margins["middle-heading"][0] > 0
        assert margins["closing"][1] == 0
        assert margins["grid-heading"][0] == 0
        assert margins["contents-heading"][0] == 0
        assert margins["padded-heading"][0] > 0
        assert margins["details-closing"][1] == 0
        assert margins["grid-details-closing"][1] == 0
        assert margins["group-closing"][1] == 0
        assert margins["framed-group-closing"][1] == 0
        assert margins["mid-group-closing"][1] > 0
        trapped = render_probes_model.evaluate_probe(page, "trappedMargins")
        assert not [
            f
            for f in trapped
            if f["id"]
            in {
                "frame",
                "grid-frame",
                "contents-frame",
                "details-frame",
                "group-frame",
                "framed-group",
            }
        ], trapped
        assert any(
            f["id"] == "padded" and f["child"] == "h2" and not f["frameDeclared"]
            for f in trapped
        ), trapped
        page.locator("#padded").evaluate(
            "el => el.style.setProperty('--lf-block-frame', '1')"
        )
        assert not [
            f
            for f in render_probes_model.evaluate_probe(page, "trappedMargins")
            if f["id"] == "padded"
        ]


def test_the_page_edge_is_no_frame(browser, serve):
    """A page with no Layout keeps the browser's margin on its body, and the live root
    scrolls, so the root holds that margin in. The root draws no frame, its edge
    being the window's. Shell padding is viewport spacing, including Leaf's head room;
    a border makes the shell an actual frame whose edges can be read."""
    page = open_page(
        browser, serve(leaf_page("No Layout", "<p>Plain prose.</p>", layout=None))
    )
    margin = page.evaluate("() => getComputedStyle(document.body).marginTop")
    trapped = render_probes_model.evaluate_probe(page, "trappedMargins")
    page.evaluate("() => document.documentElement.style.padding = '12px'")
    padded = render_probes_model.evaluate_probe(page, "trappedMargins")
    page.evaluate("() => document.documentElement.style.border = '1px solid'")
    framed = render_probes_model.evaluate_probe(page, "trappedMargins")
    page.close()

    assert margin == "8px", "the body lost the browser's margin, so this tests nothing"
    assert trapped == [], trapped
    assert padded == [], padded
    assert [f["at"] for f in framed] == ["<html>", "<html>"], framed


def test_a_row_at_a_frame_edge_holds_the_trim_by_declaring_it(browser, serve, subtests):
    """A row holds its edge whether it declares the frame or receives its edge from
    outside. The advice names the actual split, and its documented declaration stops
    that trim. An unframed row's deliberate item margins remain the author's choice.
    The advice names each row by its id, so every case stands on one page."""
    cases = [
        (display, frame)
        for display in ("flex", "grid")
        for frame in ("1", "trim", "propagated")
    ]

    def rows(display, frame):
        name = f"{display}-{frame}"
        row = f"""<div id="row-{name}" style="display:{display};grid-template-columns:1fr 1fr;
      gap:12px;padding:24px;--lf-block-frame:{"0" if frame == "propagated" else frame}">
  <p id="left-{name}">Left.</p><p id="right-{name}">Right.</p>
</div>"""
        if frame == "propagated":
            row = f'<div style="--lf-block-frame:1">{row}</div>'
        return f"{row}<p>Following text keeps the rows apart.</p>"

    deliberate = "".join(
        f"""<div id="deliberate-{display}" style="display:{display};grid-template-columns:1fr 1fr">
  <p style="margin-block-start:0">One deliberately higher item.</p>
  <p style="margin-block-start:13px">One lower item.</p>
</div>"""
        for display in ("flex", "grid")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Split rows",
                "<h1>Rows</h1>"
                + "".join(rows(display, frame) for display, frame in cases)
                # Column items declare their end edge; keep the unframed controls
                # inside one item, followed by text that receives that edge.
                + "<div>"
                + deliberate
                + "<p>Following text keeps the rows away from the page frame's edges.</p></div>",
            )
        ),
    )

    def tops(name):
        return page.evaluate(
            """name => ['left', 'right'].map(side => Math.round(
              document.getElementById(`${side}-${name}`).getBoundingClientRect().top))""",
            name,
        )

    def split(identity):
        return [
            f
            for f in render_probes_model.evaluate_probe(page, "splitEdges")
            if f["id"] == identity
        ]

    assert not split("deliberate-flex") and not split("deliberate-grid")
    for display, frame in cases:
        with subtests.test(display=display, frame=frame):
            name = f"{display}-{frame}"
            left, right = tops(name)
            assert left != right
            assert any(f["edge"] == "above" for f in split(f"row-{name}"))
            page.locator(f"#row-{name}").evaluate(
                "el => el.style.setProperty('--lf-holds-edge', '1')"
            )
            left, right = tops(name)
            assert left == right
            assert not split(f"row-{name}")


def test_every_idiom_in_the_catalog_stands_in_a_corpus_source(browser):
    """The sweep above is the corpus's own gate, and an idiom no source holds never
    reaches it: the shape passes every test it has, because it has none. It is the
    floor test_every_widget_in_the_vocabulary_stands_in_a_corpus_source is for widgets, and
    the reason it is here rather than beside that one is that an idiom is declared as a
    selector, which only a layout engine can answer.

    Asked of the authored markup and not of the upgraded page, so an idiom stands
    because an example writes it rather than because a widget's own rendering happens
    to match — a `<table>` a module builds demonstrates nothing about the shape an
    author is being pointed at. The corpus is left out for the same reason it is left
    out of the widget floor: generated from the others, it can only repeat them.

    Every key is put to the engine, so a key that is not a selector fails here too.
    `pre > code.language-*` would be one: readable, matching nothing, and with no
    other way to be checked."""
    registry = incoming_registry(
        [
            schema_model.ASSETS,
            schema_model.DEFAULT_PACKAGE,
            COMMAND_HUB_PACKAGE,
        ]
    )
    idioms = [
        key for key in registry if not key.startswith("$") and not is_element_name(key)
    ]
    assert idioms, "no idioms read — an empty catalog demonstrates itself"
    # Parsed rather than loaded, so an example's own scripts, whose imports name the
    # server's `/runtime/` paths, never run here.
    page = browser.new_page()
    held, invalid = set(), set()
    for example in authored_sources():
        answer = page.evaluate(
            """([html, selectors]) => {
                const doc = new DOMParser().parseFromString(html, "text/html");
                const held = [], bad = [];
                for (const s of selectors) {
                    try { if (doc.querySelector(s)) held.push(s); }
                    catch { bad.push(s); }
                }
                return {held, bad};
            }""",
            [example.read_text(), idioms],
        )
        held |= set(answer["held"])
        invalid |= set(answer["bad"])
    page.close()

    assert not invalid, f"not selectors, so nothing can ask for them: {sorted(invalid)}"
    assert not set(idioms) - held, (
        f"no example holds {', '.join(sorted(set(idioms) - held))}"
        " — see examples/AGENTS.md"
    )


# Computed values, so a shorthand in one sheet and its longhands in the other read as
# one answer, and a var() and the length it resolves to are the same reading.
ORDER_SENSITIVE = (
    "display",
    "visibility",
    "position",
    "zIndex",
    "width",
    "height",
    "minWidth",
    "minHeight",
    "color",
    "backgroundColor",
    "borderTopColor",
    "borderTopWidth",
    "borderTopStyle",
    "borderTopLeftRadius",
    "boxShadow",
    "outlineColor",
    "outlineWidth",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "textAlign",
    "paddingTop",
    "paddingLeft",
    "opacity",
    "cursor",
    "resize",
)

COMPUTED_FACES = """([properties]) => {
    const faces = {};
    const counted = new Map();
    for (const element of document.querySelectorAll('body *')) {
        // getAttribute, because an SVG element's className is an SVGAnimatedString and
        // every one of them would key as the same element.
        const stem =
            element.tagName.toLowerCase() + '.' + (element.getAttribute('class') ?? '');
        const nth = (counted.get(stem) ?? 0) + 1;
        counted.set(stem, nth);
        const computed = getComputedStyle(element);
        faces[stem + '#' + nth] = properties.map((name) => computed[name]);
    }
    return faces;
}"""

RELOCATE_ADOPTED = """async () => {
    const rules = document.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules]);
    // The page states its layer order in the first rule it loads (layer.py,
    // DOCUMENT_LAYER_ORDER). A copy standing first has to state it again, or the first layer
    // its own rules name becomes the lowest.
    const order = [...document.styleSheets].map((sheet) => sheet.cssRules[0])
        .find((rule) => rule instanceof CSSLayerStatementRule);
    const style = document.createElement('style');
    style.textContent = [order, ...rules].map((rule) => rule.cssText).join('\\n');
    // A copy: adoptedStyleSheets is a live array, so the assignment below would empty
    // the saved reference along with it.
    window.__lfAdopted = {sheets: [...document.adoptedStyleSheets], style};
    document.head.prepend(style);
    document.adoptedStyleSheets = [];
    await new Promise((settled) =>
        requestAnimationFrame(() => requestAnimationFrame(settled)));
    return {adopted: rules.length, linked: (style.sheet?.cssRules.length ?? 1) - 1};
}"""

RESTORE_ADOPTED = """async () => {
    const {sheets, style} = window.__lfAdopted;
    style.remove();
    document.adoptedStyleSheets = sheets;
    await new Promise((settled) =>
        requestAnimationFrame(() => requestAnimationFrame(settled)));
    return document.adoptedStyleSheets.length;
}"""


# The layer's own list of aims, read from the rule that floors them rather than copied
# here: a control joins the floor by joining that selector list, and the sweep below has
# to follow it there. The rule states both floors; a control that hangs a reach leaves
# the block floor to it, and one a flex or grid container could squeeze states it as
# padding.
AIM_FLOOR_RULE = "min-width: var(--lf-aim-floor); min-height: var(--lf-face-floor, var(--lf-aim-floor));"


def aim_selectors():
    sheet = layer_model.stylesheet(
        schema_model.ASSETS / "shadow.css", schema_model.ASSETS
    )
    rules = [
        rule
        for rule in tinycss2.parse_stylesheet(
            sheet, skip_comments=True, skip_whitespace=True
        )
        if rule.type == "qualified-rule"
        and " ".join(tinycss2.serialize(rule.content).split()) == AIM_FLOOR_RULE
    ]
    assert len(rules) == 1, f"{len(rules)} rules in shadow.css state the aim floor"
    return " ".join(tinycss2.serialize(rules[0].prelude).split())


# Everything an injected control still draws once the medium has taken the press away.
# `cursor` first, the hand being the plainest promise a page makes; the rest is the dress
# a control wears — a chip ground, a pill's corner, a border, a link's underline, a
# summary's marker. Colour is not read: a chip that is red is saying something, and what a
# control says is the other half of this bargain rather than this half. Every box
# inherits a list style, but only a list item, as a summary is, draws its marker.
PRINTED_OFFERS = """() => [...document.querySelectorAll('[data-lf-offer]')]
  .filter(n => n.checkVisibility() && n.getBoundingClientRect().width > 0)
  .map(n => {
    const s = getComputedStyle(n);
    return {
      what: (n.className || n.tagName).toString().trim().split(/\\s+/)[0],
      said: n.hasAttribute('data-lf-said'),
      pressable: [
        s.cursor === 'pointer' && 'a pointer hand',
        s.backgroundColor !== 'rgba(0, 0, 0, 0)' && 'a filled ground',
        parseFloat(s.borderTopLeftRadius) > 0 && 'a rounded corner',
        parseFloat(s.borderTopWidth) > 0 && 'a border',
        s.textDecorationLine.includes('underline') && 'an underline',
        s.display === 'list-item' && s.listStyleType !== 'none' && 'a marker',
      ].filter(Boolean),
    };
  })"""

# Each disclosure and whether the sheet shows its authored content. Injected controls
# may sit beside that content for keyboard order, but are intentionally absent on paper.
DISCLOSURES = """() => [...document.querySelectorAll('details')]
  .filter(d => !d.closest('.lf-chrome'))
  .map(d => ({
    open: d.open,
    displayed: d.checkVisibility(),
    summary: (d.querySelector('summary')?.textContent || '').trim().slice(0, 40),
    // What a disclosure holds is its content, a widget's generated words included,
    // and not the runtime's apparatus, which paper drops. An authored output
    // placeholder that is explicitly hidden has no paper reading. A `display:
    // contents` child draws no box of its own, so checkVisibility() is false for
    // it even when its children show; it is read by what it holds.
    shown: (function shown(parent) {
      return [...parent.children].filter(c =>
        !c.matches('summary, script, style, template, .lf-ui') && !c.hidden)
        .every(c => getComputedStyle(c).display === 'contents'
          ? shown(c) : c.checkVisibility());
    })(d),
  }))"""


def adopted_sheet_findings(page):
    """The runtime's sheets are adopted, so they cascade after base.css and after every
    package theme concatenated onto it. That position is an accident of how they are
    delivered, and a rule that wins by it beats the page's own rule at equal specificity
    — a default outranking the thing it is a default for. Nothing catches that, because
    no test and no browser gate can read a rule that never applied: .lf-ui's face stated
    there would draw .lf-ref at 14px ink where its own rule asks for 11.5px muted, and
    .lf-margin-more's ink would never reach the `…` it is written for.

    So the same rules are served from a stylesheet standing first in the head instead.
    Specificity does not change, so every computed value that moves was decided by sheet
    order alone. Zero of them is the contract: what the runtime lays over the page has
    to beat page and widget alike, and it must do that on its selectors rather than on
    where it is delivered. The chrome's guard (styles/chrome-guard.css) is the one rule
    built to win by delivery: it weighs one class and rolls back a page rule of that
    weight by standing after it.

    Layer order is the one other thing the move could reverse. A module sheet adopted
    first names `lf-base` before chrome.css names `lf-reset`, so the copy opens with the
    statement the page's first sheet makes (`@layer lf-reset, lf-base, lf-layouts`). An
    anonymous layer base.css opens meets nothing here: every rule in it asks for a body
    without `data-lf-presented` or `data-lf-upgraded`, and open_page has waited for both.

    A tie shows only where both rules meet one element, so this reads the corpus."""
    page.evaluate("() => document.getAnimations().forEach((one) => one.pause())")
    adopted = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])
    rules = page.evaluate(RELOCATE_ADOPTED)
    assert rules["adopted"] and rules["adopted"] == rules["linked"], (
        f"{rules['adopted']} adopted rules became {rules['linked']} linked ones,"
        " so the comparison below is between a page and itself"
    )
    linked = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])
    # Put the sheets back. The corpus is still going about its business — the
    # gallery builds a replay frame, a pulse reaches its next step — and those
    # values move whatever this test does to the cascade. A value the sheet's
    # position decided comes back when the position does; one the page moved by
    # itself stays where it went.
    assert page.evaluate(RESTORE_ADOPTED), "the sheets were not put back"
    restored = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])

    assert len(adopted) > 1000, f"only {len(adopted)} elements read from the corpus"
    decided = []
    for key in adopted.keys() & linked.keys() & restored.keys():
        moved = [
            f"{ORDER_SENSITIVE[at]} {was} -> {now}"
            for at, (was, now, back) in enumerate(
                zip(adopted[key], linked[key], restored[key], strict=True)
            )
            if was != now and back == was
        ]
        if moved:
            decided.append(f"{key}: {', '.join(moved)}")
    if not decided:
        return []
    return [
        f"{len(decided)} of {len(adopted)} elements are drawn by the adopted sheet's"
        " position rather than by its selectors:\n" + "\n".join(sorted(decided)[:20])
    ]


def short_aim_findings(page):
    """One floor, and it has to reach the page as well as the chrome.

    The rule naming Leaf's aims inside chrome.css's `@scope` would floor the controls in
    the runtime's own chrome and nothing else: under a finger, the page's buttons and
    its margin entries would stand below 44px while those inside the chrome were
    correct. Stated in shadow.css it reaches the document, the
    chrome, and the declared widget trees alike.

    Reach is only half of it. The floor is one rule at each control's own weight, so any
    rule that states a minimum of its own for one of these outranks it — and a package's
    38px button or the chrome's 28px step is shorter than a finger. Those fold the floor
    in with max(), and this sweep is what says they did: it reads the layer's selector
    list, then measures every visible control, with any reach it hangs past its box,
    under an emulated finger."""
    return _short_aims(page, every_tab=False)


def short_aim_findings_in_every_tab(page):
    """The same floor, read as every tab opens it, wherever the page is sized.

    A page's own CSS can shrink a control under a narrow window's rules, and a tab's
    content stands in the layout only while that tab is open, so a reading of the first
    tab at desktop width would never meet a control that falls below the floor at a
    phone's width. Each tab, and each tab inside it, is opened once, and what that
    shows, its panel and the chrome, is read; the rest of the page was read before the
    first tab opened."""
    return _short_aims(page, every_tab=True)


NEXT_TAB = """(opened) => {
  // The last unopened tab in document order, so the tabs a tab opens, which stand
  // after it, are all opened before the strip they hang from goes on to its next tab.
  const tab = [...document.querySelectorAll('[role="tab"]')].findLast(
    (tab) =>
      !tab.closest('.lf-chrome') &&
      !tab.closest('[hidden]') &&
      tab.checkVisibility() &&
      !opened.includes(tab.getAttribute('aria-controls')),
  );
  return tab?.getAttribute('aria-controls') ?? null;
}"""


# Press the tab that opens a panel, or a sibling of it in its strip (`away`). Pressed by
# script: a strip that runs past a phone's width leaves tabs outside the window, and
# what is under test is the content the tab opens, not the strip's reach.
OPEN_TAB = """([id, away]) => {
  const tab = [...document.querySelectorAll('[role="tab"]')].find(
    (tab) => tab.getAttribute('aria-controls') === id,
  );
  const siblings = [...tab.parentElement.closest('.lf-tabstrip').querySelectorAll('[role="tab"]')];
  (away ? siblings.find((other) => other !== tab) : tab).click();
}"""


def _short_aims(page, *, every_tab):
    short, seen = {}, 0
    selectors = aim_selectors()

    def read(roots, where):
        nonlocal seen
        measured = aims.floored_aims.all(
            roots, {"selectors": selectors, "deadline": SERVED_TIMEOUT_MS}
        )
        assert measured["floor"] == 44, f"a finger asked for {measured['floor']}px"
        seen += measured["seen"]
        for found in measured["short"]:
            short.setdefault(found, []).append(where)

    with under_a_finger(page):
        read(page.locator(":root"), "first")
        opened = []
        while every_tab and (tab := page.evaluate(NEXT_TAB, opened)):
            opened.append(tab)

            def opening(tab=tab, away=False):
                page.evaluate(OPEN_TAB, [tab, away])
                rendered(page)

            def reopening(tab=tab):
                # Away to a sibling and back, which opens the tab afresh; what the
                # sibling's own opening raised is set aside with it.
                opening(tab, away=True)
                page.lf_resize_notices.clear()
                opening(tab)

            # Opening a tab hands the browser a block of new layout, and under load it
            # may say once that a ResizeObserver delivery was deferred.
            confirming_resize_notices(page, opening, reopening)
            # What the opening shows: the panel, and the chrome the runtime draws for
            # it, such as the margin's entries for what the panel holds.
            read(page.locator(f'[id="{tab}"], body > div.lf-chrome'), tab)
    assert seen > 30, f"only {seen} aims stood on the corpus"
    if not short:
        return []
    return [
        f"{len(short)} aims are smaller than 44px under a finger, of {seen} read:\n"
        + "\n".join(
            f"{found} (open on {', '.join(dict.fromkeys(tabs[:3]))})"
            for found, tabs in sorted(short.items())
        )
    ]


@contextmanager
def under_a_finger(page):
    """Show the page to a coarse pointer, as the aim floor's own rules read it."""
    cdp = devtools(page)
    cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
    try:
        assert page.evaluate("() => matchMedia('(pointer: coarse)').matches"), (
            "the touch emulation never reached Leaf's coarse-pointer rules"
        )
        yield
    finally:
        cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": False})
        cdp.detach()


def pressable_paper_findings(page):
    """Nothing on a sheet is interactive, so nothing on it should look as though it is.

    Injected controls go on paper — but the ones whose label is the page speaking stay,
    because their words are the page's only statement of what they say, and they can
    come through still dressed as controls: the command hub's counts as filled pills
    with a pointer hand, its worktree heads with a disclosure marker, a decision's
    links underlined. The words are what data-lf-said
    keeps; the shape was never part of that bargain.

    A shut disclosure is the same fault from the other side — the words are in the
    document, nothing on the sheet says so, and there is no press to open it with. The
    layer prints a settled group's cards and an inactive tab's panel open; <details>
    puts content behind a gesture too, and printed shut it is a stub.

    Both readings are taken on screen first, and that half is what makes the print half
    mean anything: a corpus whose controls were bare and whose disclosures were open
    everywhere would pass the assertions below while proving nothing about the medium.
    """
    page.locator('[role="tab"][aria-controls="corpus-command-hub"]').click()
    expect(page.locator("#corpus-command-hub")).to_be_visible()
    on_screen = page.evaluate(PRINTED_OFFERS)
    assert sum(1 for offer in on_screen if offer["pressable"]) > 20, (
        f"the page draws almost nothing as pressable on screen, so paper taking it away "
        f"is not something this can see: {on_screen}"
    )
    shut = [d for d in page.evaluate(DISCLOSURES) if not d["open"]]
    assert len(shut) >= 3, f"the corpus has no shut disclosures to print: {shut}"
    assert not any(d["displayed"] and d["shown"] for d in shut), (
        f"the page shows what its shut disclosures hold before the medium changes: {shut}"
    )

    # Each switch waits out the rendering update it causes, so paper is read as a
    # laid-out sheet and the corpus is back on screen before the next reading. In the
    # update into print, Chromium 159 keeps some boxes' frame trim (rendered.css) at
    # its screen result although their parents' computed values no longer match it,
    # and corrects them only at the next style write on the root, which the runtime
    # makes while observers deliver. The boxes already delivered then resize and the
    # browser reports a ResizeObserver loop, so this round-trip's loop notices are set
    # aside; every other problem still reaches the fixture.
    outside = getattr(page, "lf_resize_notices", None)
    page.lf_resize_notices = []
    try:
        page.emulate_media(media="print")
        one_frame(page)
        printed = page.evaluate(PRINTED_OFFERS)
        # A disclosure omitted from paper altogether, such as a draft's edit history,
        # is not a visible summary concealing content from a reader of the sheet.
        on_paper = [
            d for d in page.evaluate(DISCLOSURES) if d["displayed"] and not d["open"]
        ]
        page.emulate_media(media="screen")
        one_frame(page)
    finally:
        page.lf_resize_notices = outside
    assert len(printed) >= 10, (
        f"paper kept {len(printed)} injected controls, which is too few for the "
        f"assertion below to be about the ones that speak"
    )
    assert on_paper, "no shut disclosure printed, so none was read on paper"
    dressed = [
        f"{offer['what']} still draws {', '.join(offer['pressable'])}"
        for offer in printed
        if offer["pressable"]
    ]
    findings = []
    if dressed:
        findings.append(
            f"{len(dressed)} of the {len(printed)} controls paper kept still promise "
            "a press nothing on a sheet can answer:\n  " + "\n  ".join(dressed)
        )
    if stubs := [d for d in on_paper if not d["shown"]]:
        findings.append(
            "a shut disclosure printed as a summary and a stub, with no press on the "
            f"sheet to open it: {stubs}"
        )
    return findings


# From a box's last line of text to the inside of its lower border, and whether the box
# scrolls sideways at all, since one that fits has no bar to clear.
TEXT_CLEAR_OF_BAR = """(box) => {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let last = -Infinity;
    for (let node; (node = walk.nextNode());) {
        if (!node.data.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) last = Math.max(last, r.bottom);
    }
    const s = getComputedStyle(box);
    return { scrolls: box.scrollWidth > box.clientWidth,
             clear: Math.round(box.getBoundingClientRect().bottom
                               - parseFloat(s.borderBottomWidth) - last) };
}"""


def test_a_box_of_text_that_scrolls_leaves_its_last_line_clear_of_the_bar(
    browser, serve
):
    """macOS draws an overlay scrollbar over a scroller's own block end and widens it to
    a 15px track under the pointer, so a thread's code block, 8px of padding under its
    last line, would lose half that line to the bar the moment the user reached for it.
    A table, or a code block that keeps its lines (`white-space: pre`) where the theme
    would wrap them, scrolls sideways and keeps 15px clear under its last line,
    and the room costs it none of its width: a block child would drop the code block's
    inline-end padding from what it scrolls, enough to stop a block that overflowed by
    less than that and loop. One that fits keeps the same clearance, so becoming
    scrollable never moves the following content a frame after layout."""
    url = serve(WIDE_TABLE_PAGE)
    wide = "word " * 60
    root = panel_comment(
        serve.page_dir,
        "A wide block that keeps its lines:\n\n"
        f'<pre style="white-space: pre"><code>{wide}\n{wide}</code></pre>'
        "\n\nAnd one that fits:\n\n```\nshort\n```",
        {"element": "p"},
        author="agent",
    )
    page = open_page(browser, url)
    open_panel_thread(page, root)
    measured = page.evaluate(
        """() => {
        const read = """
        + TEXT_CLEAR_OF_BAR
        + """;
        const [wide, fits] = document.querySelectorAll(
          '.lf-fp-view[data-lf-route="thread"] .lf-msg-body pre');
        const reading = { table: read(document.querySelector('#sessions')),
                          wide: read(wide), fits: read(fits),
                          fitsPad: parseFloat(getComputedStyle(fits).paddingBottom),
                          width: wide.scrollWidth };
        const bare = document.createElement('style');
        bare.textContent = 'pre::after { display: none !important }';
        document.head.append(bare);
        reading.bareWidth = wide.scrollWidth;
        bare.remove();
        return reading;
    }"""
    )
    for name in ("table", "wide"):
        assert measured[name]["scrolls"], f"the {name} fits, so it proves nothing"
        assert measured[name]["clear"] >= 15, measured
    assert not measured["fits"]["scrolls"], measured
    assert measured["width"] == measured["bareWidth"], measured
    assert (
        measured["fitsPad"] + 8 <= measured["fits"]["clear"] <= measured["fitsPad"] + 11
    ), measured


def test_horizontal_scrollbar_clearance_does_not_change_after_layout(
    browser, serve, subtests
):
    """The track's clearance is already present when a box gains horizontal overflow.

    A scroll-state query added it on the next frame, shifting the following control
    after both the first layout and the layout caused by a resize. Each box stands in a
    plain wrapper, since in a flow a block may grow into the wide room rather than
    overflow.
    """
    words = "0123456789" * 6
    boxes = {
        "code": f'<pre style="white-space: pre">{words}</pre>',
        "table": f"<table><tr><td>{words}</td></tr></table>",
        "widget": f'<div style="overflow:auto hidden;white-space:pre">{words}</div>',
    }
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Stable scrollbar clearance",
                "".join(
                    f'<div id="{name}" style="width:1000px">{box}'
                    "<button>Following control</button></div>"
                    for name, box in boxes.items()
                ),
            )
        ),
    )
    page.locator("#widget > div").evaluate(
        "element => element.classList.add('lf-text-scroller')"
    )
    for name in boxes:
        with subtests.test(box=name):
            readings = page.locator(f"#{name}").evaluate("""async section => {
              const box=section.firstElementChild, following=section.lastElementChild;
              const read=()=>({height:box.getBoundingClientRect().height,
                following:following.getBoundingClientRect().top,
                scrolls:box.scrollWidth>box.clientWidth});
              const readings=[read()];
              section.style.width='200px';
              readings.push(read());
              for(let i=0;i<3;i++) {
                await new Promise(requestAnimationFrame);
                readings.push(read());
              }
              return readings;
            }""")
            assert not readings[0]["scrolls"], readings
            assert all(reading["scrolls"] for reading in readings[1:]), readings
            assert all(
                reading["height"] == readings[0]["height"]
                and reading["following"] == readings[0]["following"]
                for reading in readings
            ), readings


@pytest.mark.parametrize(
    ("browser_fixture", "track"),
    [("browser", 0), ("scrollbar_browser", 15), ("scrollbar_browser", 20)],
)
def test_a_diagrams_reserved_box_includes_its_scrollbar_clearance(
    request, serve, browser_fixture, track
):
    """The diagram fits standard tracks; a wider native track grows without clipping.

    An ample authored reservation is stable through startup on either platform's
    font metrics. Removing it exposes the natural drawing and native track sizes;
    the overlay and classic track share the drawing's own blank bottom padding.
    """
    source = named_source("security-boundary").read_text()
    # The example's chain fits any column it is laid out for; a row of six calls
    # still runs past a 678px viewport and scrolls, which this test needs.
    source, drawn = re.subn(
        r'(id="security-before-flow") data-height="449"(>\s*<pre>).*?</pre>',
        lambda m: f'{m[1]} data-height="240"{m[2]}\n{FAN_OUT}</pre>',
        source,
        count=1,
        flags=re.S,
    )
    assert drawn == 1, "the example's diagram moved, so this test draws nothing"
    if track:
        source = source.replace(
            "</head>",
            "<style>.lf-diagram-drawing::-webkit-scrollbar "
            f"{{ height:{track}px }}</style></head>",
        )
    page = request.getfixturevalue(browser_fixture).new_page(
        viewport={"width": 678, "height": 900}
    )
    page.add_init_script("""window.diagramFrames = [];
      function read() {
        const box = document.querySelector('#security-before-flow');
        const following = document.querySelector('#security-counterexample');
        if(box && following) {
          const svg=box.querySelector('svg');
          const scroller=box.querySelector('.lf-diagram-drawing') ?? box;
          const ink=svg?.getBBox({stroke:true});
          const bottom=ink && new DOMPoint(ink.x,ink.y+ink.height).matrixTransform(svg.getScreenCTM()).y;
          window.diagramFrames.push({drawn:!!svg,visible:box.checkVisibility({visibilityProperty:true}),
            height:box.getBoundingClientRect().height,
            following:following.getBoundingClientRect().top,
            track:scroller.offsetHeight-scroller.clientHeight,
            clear:svg ? box.getBoundingClientRect().bottom-bottom : null});
        }
        if(!window.diagramFramesDone) requestAnimationFrame(read);
      }
      requestAnimationFrame(read);
    """)
    render_probes_model.install_driver(page)
    page.goto(serve(source))
    wait_until_ready(page)
    frames = page.evaluate("""async () => {
      for(let i=0;i<3;i++) await new Promise(requestAnimationFrame);
      window.diagramFramesDone=true;
      return window.diagramFrames;
    }""")
    frames = [frame for frame in frames if frame["visible"]]
    assert frames, frames
    assert frames[-1]["drawn"], frames
    assert frames[-1]["track"] == track, frames
    assert frames[-1]["clear"] >= max(15, track + 1), frames
    assert {frame["height"] for frame in frames} == {240}, frames
    assert len({frame["following"] for frame in frames}) == 1, frames
    # A missing or underestimated reservation must not sacrifice content to the bar;
    # extra reserved room must not stretch the drawing into it. Each reading authors
    # the diagram's `data-height` in its place.
    reservations = page.locator("#security-before-flow").evaluate("""box => {
      const svg=box.querySelector('svg');
      box.removeAttribute('data-height');
      const natural=svg.getBoundingClientRect().height;
      return [null, natural - 16, natural + 100].map(height=>{
        if (height === null) box.removeAttribute('data-height');
        else box.setAttribute('data-height', String(height));
        const bounds=box.getBoundingClientRect(), ink=svg.getBBox({stroke:true});
        const bottom=new DOMPoint(ink.x,ink.y+ink.height).matrixTransform(svg.getScreenCTM()).y;
        return {height:bounds.height,svg:svg.getBoundingClientRect().height,
          clear:bounds.bottom-bottom};
      });
    }""")
    natural = reservations[0]["svg"]
    height = natural + max(0, track - 15)
    assert 0 < height < 240, reservations
    assert [reading["height"] for reading in reservations] == [
        height,
        height,
        natural + 100,
    ]
    assert {reading["svg"] for reading in reservations} == {natural}
    assert all(reading["clear"] >= max(15, track + 1) for reading in reservations), (
        reservations
    )
    page.emulate_media(media="print")
    printed = page.locator("#security-before-flow").evaluate("""box => ({
      height:box.getBoundingClientRect().height,
      svg:box.querySelector('svg').getBoundingClientRect().height
    })""")
    assert printed["height"] == printed["svg"], printed


def test_a_widget_box_of_text_that_scrolls_leaves_its_last_line_clear_of_the_bar(
    browser, serve
):
    """A box a widget makes scroll text sideways, a diff's file or a call group, sat its
    last line 4px and 2px above its edge, under the 15px track the pointer widens. Each
    keeps that line 15px clear once it scrolls."""
    url = serve(
        leaf_page(
            "Wide calls",
            '<h1 id="t">Call change</h1>'
            '<lf-call-diff id="calls" source="calls-data" diff="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    wide = "_".join(["argument"] * 40)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(
            call_node(
                "changed()",
                "app.py",
                1,
                children=[call_node(f"{wide}()", "app.py", 2, status="added")],
            )
        ),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        f"@@ -1 +1,2 @@\n changed()\n+{wide}()\n",
    )
    page = open_page(browser, url)
    expect(page.locator("#calls .lf-call-group")).to_have_attribute("open", "")
    page.wait_for_function("() => document.querySelector('lf-diff[data-lf-rendered]')")
    measured = page.evaluate(
        """() => {
        const read = """
        + TEXT_CLEAR_OF_BAR
        + """;
        const diff = document.querySelector('#patch');
        return { calls: read(document.querySelector('#calls .lf-call-group-body')),
                 file: read(diff.querySelector('code[data-code]')) };
    }"""
    )
    for name, reading in measured.items():
        assert reading["scrolls"], f"the {name} fits, so it proves nothing"
        assert reading["clear"] >= 15, measured


def test_scrollbar_clearance_reads_main_when_it_is_the_scroller(browser, serve):
    """The page's main region can itself own the horizontal track."""
    source = leaf_page(
        "Scrolling main",
        '<button style="flex: 0 0 600px; height: 40px; margin: 0">Wide choice</button>',
        layout=None,
    ).replace(
        "<main>",
        '<main style="display: flex; box-sizing: content-box; width: 240px; '
        'max-width: none; overflow: auto; padding: 0; border: 0">',
    )
    page = open_page(browser, serve(source))
    assert page.locator("main").evaluate("box => box.scrollWidth > box.clientWidth")
    findings = render_probes_model.evaluate_probe(page, "scrollbarClearance")
    assert len(findings) == 1, findings
    assert findings[0]["at"].startswith("<main"), findings
    assert findings[0]["clear"] == 0, findings
    page.add_style_tag(content="main { padding-bottom: 15px !important; }")
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []


def test_scrollbar_clearance_accepts_room_allocated_to_a_classic_track(
    scrollbar_browser, serve
):
    """A classic scrollbar has its own track below the content, so needs no spacer."""
    source = leaf_page(
        "Classic scrollbar room",
        '<h1 id="t">Allocated track</h1>'
        f'<div id="classic">{"sideways words " * 30}</div>',
        head="""<style>
          #classic { width: 240px; overflow: auto; white-space: nowrap;
                     padding: 0; border: 0; }
          #classic::-webkit-scrollbar { height: 20px; }
        </style>""",
    )
    page = open_page(scrollbar_browser, serve(source))
    allocated = page.locator("#classic").evaluate(
        """box => ({scrolls: box.scrollWidth > box.clientWidth,
                     track: box.offsetHeight - box.clientHeight})"""
    )
    assert allocated["scrolls"] and allocated["track"] == 20, allocated
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []


def test_scrollbar_clearance_reads_svg_ink_inside_its_scaled_viewport(browser, serve):
    """SVG has no offsetHeight; its viewport clips ink without erasing it from the
    reading. Empty space inside that viewport can clear the track just like padding."""
    source = leaf_page(
        "Drawing clearance",
        '<h1 id="t">Drawing clearance</h1>'
        '<div id="drawing"><svg width="600" height="100" viewBox="0 0 300 50">'
        '<defs><rect width="300" height="50"/></defs>'
        '<rect id="ink" width="300" height="50"/></svg></div>',
        head="""<style>
          #drawing { width:240px; overflow:auto; transform:scale(.75);
                     transform-origin:top left; }
          #drawing svg { display:block; max-width:none; }
        </style>""",
    )
    page = open_page(browser, serve(source))
    assert page.locator("#drawing").evaluate(
        "box => box.scrollWidth > box.clientWidth && box.offsetHeight === box.clientHeight"
    ), "the positive control needs horizontal overflow without a classic track"
    findings = render_probes_model.evaluate_probe(page, "scrollbarClearance")
    assert len(findings) == 1, findings
    assert findings[0]["at"] == "<div id=drawing>", findings
    assert findings[0]["clear"] == 0, findings
    # The SVG viewport still reaches the bottom; only its drawing gains 20 CSS px
    # of room through the viewBox's 2x scale (15 screen pixels after the CSS scale).
    page.locator("#ink").evaluate("rect => rect.setAttribute('height', '40')")
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []
    # A nested clip can hide the same lower ink without adding space to the SVG.
    page.locator("#drawing").evaluate("""box => {
      const svg = box.querySelector('svg');
      svg.querySelector('#ink').setAttribute('height', '50');
      const clip = document.createElement('div');
      clip.style.cssText = 'width:600px; height:80px; overflow:hidden';
      box.style.height = '100px';
      box.append(clip);
      clip.append(svg);
    }""")
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []


FRAMED_TABLES_PAGE = leaf_page(
    "Framed tables",
    """
<h1 id="t">Checks</h1>
<table id="bare"><tr><th scope="row">Error rate</th><td><code>0.11%</code></td></tr></table>
<table id="allocated" data-width="wide"><tr><th>Session</th><td>9:00</td></tr></table>
<figure data-width="available">
<table id="figure-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-group id="figure-asked" label="Which session ends?">
<h2 id="figure-asked-h">Which session ends?</h2>
<table id="figure-asked-table"><tr><th>Session</th><td>17:00</td></tr></table>
<lf-options id="figure-asked-choice">
<lf-option id="figure-asked-early" label="Early"><strong>Early</strong> End it at 16:00.</lf-option>
<lf-option id="figure-asked-late" label="Late"><strong>Late</strong> End it at 18:00.</lf-option>
</lf-options>
</lf-group>
</figure>
<lf-group id="asked" label="Which session moves?">
<h2 id="asked-h">Which session moves?</h2>
<table id="asked-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-options id="asked-choice">
<lf-option id="asked-early" label="Early"><strong>Early</strong> Move it to 8:00.</lf-option>
<lf-option id="asked-late" label="Late"><strong>Late</strong> Move it to 10:00.</lf-option>
</lf-options>
</lf-group>
<section id="checks">
<h2>Checks</h2>
<table id="framed"><thead><tr><th>Check</th><th>Observed</th></tr></thead>
<tbody><tr><th scope="row">Error rate</th><td><code>0.11%</code> / below <code>0.50%</code></td></tr></tbody></table>
</section>
<section id="wide-checks">
<h2>Sessions</h2>
<table id="wide-framed"><tr>{cells}</tr></table>
</section>
""".format(cells="".join(f"<td>value_number_{i}</td>" for i in range(10))),
)


def test_a_scrolling_table_keeps_its_caption_and_status_words_whole(browser, serve):
    """A table that scrolls its columns keeps its caption on the part of it on screen,
    rather than running on past the scrollport; and a status tag in a narrow column
    holds its word, where `overflow-wrap: anywhere` lets the table's automatic layout
    squeeze "passed" to "pas" over "sed"."""
    caption = "What the final revision demonstrates and what remains to be measured"
    source = WIDE_TABLE_PAGE.replace(
        '<table id="sessions">', f'<table id="sessions"><caption>{caption}</caption>'
    ).replace(
        "</table>",
        "</table><table id='statuses'><tr><td><span class='lf-tag ok'>passed</span></td>"
        "<td>"
        + "The replay covers every legacy export and the importer's output. " * 3
        + "</td></tr></table>",
    )
    page = open_page(browser, serve(source))
    resized(page, 360, 740)
    table = page.locator("#sessions")
    read = """t => {
      const box = t.getBoundingClientRect(), cap = t.caption.getBoundingClientRect();
      const tag = document.querySelector('#statuses .lf-tag');
      return {scrolls: t.scrollWidth - t.clientWidth,
              inside: cap.left >= box.left - 1 && cap.right <= box.right + 1,
              tagLines: Math.round(tag.getBoundingClientRect().height
                / parseFloat(getComputedStyle(tag).lineHeight))};
    }"""
    measured = table.evaluate(read)
    assert measured["scrolls"] > 0, "this table fits, so it proves nothing"
    assert measured["inside"] and measured["tagLines"] == 1, measured
    table.evaluate("t => { t.scrollLeft = t.scrollWidth; }")
    page.wait_for_function(
        """() => { const t = document.querySelector('#sessions');
                   const box = t.getBoundingClientRect(), cap = t.caption.getBoundingClientRect();
                   return t.scrollLeft > 0 && cap.left >= box.left - 1
                     && cap.right <= box.right + 1; }"""
    )


def test_a_clipped_control_in_a_widget_in_a_closed_disclosure_s_summary_is_reported(
    browser, serve
):
    """A closed disclosure draws only its summary, so a control a widget draws in its
    shadow root there is as reachable as any in the summary, and one its row clips is
    reported. The same control in the closed body is drawn nowhere and asks nothing, nor
    does one a widget's slot takes into a fold it lays out unseen."""
    row = "<div style='width: 120px; overflow: hidden'><div id='{}'></div></div>"
    source = leaf_page(
        "Clipped in a summary",
        '<h1 id="t">Clipped in a summary</h1>'
        f'<details id="shut"><summary>{row.format("in-summary")}</summary>'
        f"{row.format('in-body')}</details>"
        '<div id="slotted"></div>',
    )
    page = open_page(browser, serve(source))
    page.evaluate(
        """() => {
          for (const id of ['in-summary', 'in-body']) {
            const button = document.createElement('button');
            button.id = `${id}-control`;
            button.dataset.lfOffer = '';
            button.textContent = 'Pick';
            button.style.cssText = 'display: block; width: 300px';
            document.getElementById(id).attachShadow({mode: 'open'}).append(button);
          }
          const host = document.getElementById('slotted');
          host.attachShadow({mode: 'open'}).innerHTML =
            '<div hidden="until-found" style="content-visibility: visible;'
            + ' visibility: hidden; width: 120px; overflow: hidden"><slot></slot></div>';
          const slotted = document.createElement('button');
          slotted.id = 'slotted-control';
          slotted.dataset.lfOffer = '';
          slotted.textContent = 'Pick';
          slotted.style.cssText = 'display: block; width: 300px';
          host.append(slotted);
        }"""
    )

    clipped = render_probes_model.evaluate_probe(page, "clippedControls")

    assert [f["id"] for f in clipped] == ["in-summary-control"], clipped


def test_a_table_too_wide_to_wrap_scrolls_inside_the_wide_room(
    browser, serve, subtests
):
    """The theme's answer for a table with more in it than the column holds. Its
    columns hold what is in them, so it grows from the prose's start edge into the wide
    room only as far as they need, as a code block does, and wraps its cells past
    that; when even wrapping can't fit it scrolls inside itself — like pre, like
    lf-board — rather than out past the room. `width: 100%` has no third case: the
    table would spill, and at this viewport the window is wide enough that nothing
    would scroll to say so.

    A widget hangs a word clipped to nothing among the page's own words (.lf-quiet),
    out of flow so it holds no room. Out of flow with no positioned ancestor is
    positioned against the page, though, and a table scrolling inside itself holds
    its far column three hundred pixels past the window: the cell is there, the
    word is laid out there with it, and the page would grow a sideways scrollbar
    carrying the user to a box nobody can see. The scroller answers for it — a
    box that scrolls contains what it scrolls — so the word keeps the place on its
    own cell that every reading of it expects and the table carries it.

    Asked at both of the table's scroll positions, since the word travels with the
    cell rather than standing still while the cell moves; and the cell has to be off
    the table's own edge at the first of them, or nothing here could have escaped."""
    page = open_page(browser, serve(WIDE_TABLE_PAGE))
    with subtests.test("column"):
        measured = page.locator("#sessions").evaluate(
            """(t) => {
            const main = t.closest('main'), pad = parseFloat(getComputedStyle(main).paddingLeft);
            const start = main.getBoundingClientRect().left + pad;
            const box = t.getBoundingClientRect();
            return { start: Math.round(box.left - start), width: Math.round(box.width),
                     scrolls: Math.round(t.scrollWidth - t.clientWidth) };
        }"""
        )
        # Where the width went, then that there was width to go anywhere: a table
        # narrow enough to fit satisfies the first of these while proving nothing,
        # and it is the second that says this one was never such a table.
        assert measured["start"] == 0 and measured["width"] <= wide_width(page) + 1
        assert measured["scrolls"] > 0, "this table fits, so it proves nothing"
        assert root_overflow(page) == 0
    with subtests.test("quiet word"):
        note = plant_quiet_word(page, "#sessions td", "value_number_7")

        # At rest, then with the table scrolled to its far end; the page's own width is
        # the gate's reading, taken at each.
        read = """(n, scrolled) => {
            const table = document.querySelector('#sessions');
            if (scrolled) table.scrollLeft = table.scrollWidth;
            const word = n.getBoundingClientRect();
            const cell = n.closest('td').getBoundingClientRect();
            const shown = table.getBoundingClientRect();
            return {
                holder: n.closest('td').firstChild.data,
                scrolls: Math.round(table.scrollWidth - table.clientWidth),
                onItsCell: word.left >= Math.floor(cell.left)
                           && word.right <= Math.ceil(cell.right),
                // Within a pixel: the table scrolls to a whole-pixel scrollWidth, so a
                // cell ending on a fraction stands that fraction past the box at the end.
                cellShown: cell.left >= shown.left - 1 && cell.right <= shown.right + 1,
            };
        }"""
        measured = {
            position: {
                **note.evaluate(read, position == "scrolled"),
                "sideways": root_overflow(page),
            }
            for position in ("rest", "scrolled")
        }
        assert measured["rest"]["holder"] == "value_number_7", (
            "the word is on the marked cell"
        )
        assert measured["rest"]["scrolls"] > 0, "this table fits, so it proves nothing"
        assert not measured["rest"]["cellShown"], (
            "the cell is on screen already, so nothing here could have escaped"
        )
        assert measured["scrolled"]["cellShown"], (
            f"the table did not scroll to the cell: {measured}"
        )
        assert measured["rest"]["onItsCell"] and measured["scrolled"]["onItsCell"], (
            f"the word left the cell it belongs to: {measured}"
        )
        assert (
            measured["rest"]["sideways"] == 0 and measured["scrolled"]["sideways"] == 0
        ), f"the page grew sideways reaching for the word: {measured}"


@pytest.mark.parametrize("shape", HIDDEN_SCROLLERS)
def test_a_hidden_scroller_is_reached_once_it_is_shown(browser, serve, shape):
    """Reach leaves content the browser skips unasked, since asking about any box in
    it forces the browser to style the whole of it, and sweeps it once it is drawn.
    So a scrolling box in a closed disclosure or a tab not chosen carries no
    continuation cue until it is shown. Once shown it gets the cue and native keyboard
    reach without a lent `tabindex`."""
    html, show = HIDDEN_SCROLLERS[shape]
    page = open_page(browser, serve(html))
    box = page.locator("#unfolded")
    assert box.evaluate("(box) => box.tabIndex") == -1
    assert (
        box.evaluate("(box) => box.hasAttribute('data-lf-scroll-direction')") is False
    )
    show(page)
    expect(box).to_have_attribute("data-lf-scroll-direction", "ltr")
    reached = box.evaluate(
        """(box) => ({
            scrolls: box.scrollWidth > box.clientWidth,
            sideways: box.hasAttribute('data-lf-scroll-direction'),
        })"""
    )
    assert reached == {"scrolls": True, "sideways": True}, reached
    box.focus()
    expect(box).to_be_focused()


def _added(page: str) -> str:
    """What a LONG_PAGE variant adds at the end of its main."""
    head, tail = LONG_PAGE.split("</main>")
    return page.removeprefix(head).removesuffix("</main>" + tail)


def test_misplaced_boxes_checks_page_overflow_but_not_an_authored_scroller(
    browser, serve
):
    """The column is the page's boundary. Content inside an authored horizontal
    scroller is reachable, while an otherwise identical page box remains a real spill
    and keeps both the column and root-scrollport checks live. Leaf's margin controls
    stand in the chrome, outside the column, so none of them is a box to report."""
    source = leaf_page(
        "compact geometry boundaries",
        """
<h1>Migration plan</h1>
<lf-draft id="draft"><pre>Move the readers first.</pre></lf-draft>
<div id="scroller" style="overflow-x: auto; width: 100%">
  <span id="reachable" style="display: block; width: 700px">Reach by scrolling.</span>
</div>
<div id="root-spill" style="width: 700px">This box leaves the page.</div>
""",
    )
    page = open_page(browser, serve(source, packages=()))
    resized(page, 540, 720)
    scroller_short = page.evaluate(
        """() => {
          const scroller = document.querySelector('#scroller');
          return scroller.scrollWidth - scroller.clientWidth;
        }"""
    )
    misplaced = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    overflow = root_overflow(page)
    page.close()

    assert scroller_short > 1, "the authored scroller fits, so it proves nothing"
    assert [finding["at"] for finding in misplaced] == ["<div id=root-spill>"], (
        misplaced
    )
    assert overflow > 1, "the true page spill did not reach the root scrollport"


def test_declared_space_names_containing_holders_as_advice(browser, serve):
    """An authored or declared breakout names the containers withholding its tracks.
    Shared flows, already allocated room, ordinary tables and workspace cells keep
    their intended containment without a warning."""
    source = leaf_page(
        "Contained exhibits",
        """<div class="layout-column">
          <h1>Evidence</h1>
          <div id="plain">
            <table id="wide-table" data-width="wide"><tr><td>Wide evidence</td></tr></table>
            <lf-diff id="declared-wide"><pre>diff --git a/count.py b/count.py
--- a/count.py
+++ b/count.py
@@ -1 +1 @@
-old
+new
</pre></lf-diff>
            <table id="ordinary-table"><tr><td>Ordinary evidence</td></tr></table>
          </div>
          <aside id="framed" class="lf-callout">
            <table id="framed-table" data-width="wide"><tr><td>Framed evidence.</td></tr></table>
          </aside>
          <div id="wrapper"><section>
            <table id="nested-table" data-width="wide"><tr><td>Nested evidence.</td></tr></table>
          </section></div>
          <section id="flow">
            <div id="wide-flow" data-width="wide">Shared tracks.</div>
            <div id="allocated" data-width="available"><section id="inside-wide">
              <div id="nested-wide" data-width="wide">Already has room.</div>
            </section></div>
          </section>
          <div id="custom-grid" style="display:grid;grid-template-columns:1fr 1fr">
            <p>A companion.</p><div id="grid-wide" data-width="wide">Contained.</div>
          </div>
        </div>
        <div class="layout-workspace"><section id="workspace-cell">
          <div id="workspace-wide" data-width="wide">Uses its workspace cell.</div>
        </section></div>""",
        layout=None,
    )
    page = open_page(browser, serve(source))
    reading = render_probes_model.evaluate_probe(page, "geometryReading", [])
    contained = reading["contained"]
    assert {finding["at"]: finding["holders"] for finding in contained} == {
        "<table id=wide-table>": ["<div id=plain>"],
        "<lf-diff id=declared-wide>": ["<div id=plain>"],
        "<div id=grid-wide>": ["<div id=custom-grid>"],
        "<table id=framed-table>": ["<aside id=framed>"],
        "<table id=nested-table>": ["<div id=wrapper>"],
    }
    findings = render_check_readings.swept_faults([(1280, reading)])
    advice = [finding for finding in findings if finding.code == "contained-space"]
    assert len(advice) == 5
    assert all(finding.severity == "advice" for finding in advice)
    assert "as a section, article, details or figure" in str(advice[0])
    assert "put data-width on the frame" in str(advice[0])


def test_a_widened_wrapper_that_takes_its_words_off_the_column_is_advised(
    browser, serve
):
    """A text block starts at its holder's edge, so a wrapper reaching before the prose
    moves its words off the column, on a page the rest of which stands on it. A wide
    wrapper keeps the prose's start edge, a figure's caption is exempt, and a
    widget in the figure that declares a width of its own, as a board or a diagram
    does, is no words. A plain box that declares a width keeps the words it holds at
    its own edge, so it still takes them off the column."""
    source = leaf_page(
        "Words off the column",
        """<h1>Words off the column</h1><p>Prose sets the column.</p>
        <section id="words" data-width="available"><h2>Off</h2><p>Words.</p></section>
        <details id="more" data-width="available" open><summary>More</summary>
          <p>Words.</p></details>
        <section id="flowing"><section id="inner" data-width="available">
          <p>Words.</p></section></section>
        <section id="wide" data-width="wide"><p>Keeps its start edge.</p></section>
        <figure id="pictured" data-width="available"><div>Picture.</div>
          <figcaption>Caption.</figcaption></figure>
        <figure id="drawn" data-width="available">
          <lf-board id="board"><lf-column id="ready" label="Ready"></lf-column></lf-board>
          <figcaption>Caption.</figcaption></figure>
        <section id="boxed" data-width="available"><div data-width="available">
          <p>Words.</p></div></section>
        <div id="exhibit" data-width="available"><table><tr><td>Cell</td></tr></table></div>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    reading = render_probes_model.evaluate_probe(page, "geometryReading", [])
    found = [
        finding["at"]
        for finding in reading["contained"]
        if finding["code"] == "words-off-column"
    ]
    assert found == [
        "<section id=words>",
        "<details id=more>",
        "<section id=inner>",
        "<section id=boxed>",
    ]
    advice = render_check_readings.swept_faults([(1440, reading)])
    worded = [finding for finding in advice if finding.code == "words-off-column"]
    assert all(finding.severity == "advice" for finding in worded) and len(worded) == 4
    assert "move data-width to the block inside" in str(worded[0])


def test_the_sweep_reads_each_width_as_a_load_there_shows_it(browser, serve):
    """A width the sweep steps to is read as it settles, not partway through a
    transition the step started, which no load at that width shows. A column's
    contents map, once the window is wide enough to lay it in the margin, fades its
    labels out at the places they take over the column; a sweep up from a phone's
    window that read them mid-fade would fail the page for words they cover for a
    moment."""
    source = leaf_page(
        "Settling",
        """<div id="stage"><p id="prose">Words a fading label passes over.</p>
        <p id="label">A label that fades out</p></div>""",
        head="""<style>
#stage { position: relative; }
#stage > p { margin: 0; }
#label { transition: opacity 60s linear; }
@media (min-width: 1000px) {
  #label { position: absolute; inset: 0 auto auto 0; opacity: 0; }
}
</style>""",
    )
    # Loaded where the label stands in flow, so the step to 1200px starts the whole fade.
    context = browser.new_context(viewport={"width": 800, "height": 720})
    page = open_page(browser, serve(source), context=context)
    readings = render_check_readings.sweep(page, [1200], [])
    assert render_check_readings.swept_faults(readings) == []


def test_unpainted_padding_can_hold_focus_rings_inside_the_page_gutter(browser, serve):
    """Blank padding may cross the content edge; paint and words still may not."""
    source = leaf_page(
        "Room for focus",
        """
<header><h1>Room for focus</h1></header>
<div id="focus-room" class="probe" style="overflow: auto"><p>Reading stays in the content box.</p></div>
<div id="offscreen-room" class="probe" style="overflow: auto"><div id="offscreen" style="margin-left: 2000px; width: 100px; background: red">Reach by scrolling.</div></div>
<div id="tinted" class="probe" style="background: #eee">Tint.</div>
<div id="bordered" class="probe" style="border: 1px solid">Border.</div>
<div id="indented" class="probe" style="text-indent: -16px">Words outside.</div>
<div id="child-room" class="probe" style="overflow: auto"><p id="child" style="transform: translateX(-16px)">Child outside.</p></div>
""",
        layout="workspace",
        head="<style>.probe { margin-inline: -8px; padding-inline: 8px; }</style>",
    )
    page = open_page(browser, serve(source))
    findings = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    assert sorted((finding["code"], finding["at"]) for finding in findings) == [
        ("clipped-out", "<p id=child>"),
        ("past-column", "<div id=bordered>"),
        ("past-column", "<div id=indented>"),
        ("past-column", "<div id=tinted>"),
        ("past-column", "<p id=child>"),
    ], findings


def test_a_turned_box_clips_its_contents_to_its_turned_band(browser, serve):
    """A box turned a quarter shows across what it holds down, so what it clips to is
    the box its turned padding box covers (dom/geometry.js, `shownBand`): words it shows
    whole are not clipped out, and words held past its foot are."""
    source = leaf_page(
        "Turned column",
        """<h1>Turned column</h1>
<div id="turned"><p id="whole">Words the turned box shows whole.</p>
<p id="cut">Words past its foot.</p></div>""",
        head="""<style>
#turned { box-sizing: content-box; width: 100px; height: 400px; border: 10px solid;
  overflow: hidden; rotate: 90deg; margin: -140px auto; }
#turned p { margin: 0; }
#turned #cut { margin-top: 360px; }
</style>""",
    )
    page = open_page(browser, serve(source))
    findings = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    assert sorted((finding["code"], finding["at"]) for finding in findings) == [
        ("clipped-content", "<div id=turned>"),
        ("clipped-out", "<p id=cut>"),
    ], findings


def test_a_clipped_box_a_module_built_is_marked_as_the_modules(browser, serve):
    """A box the page's source didn't write is marked `built`, since the page's markup
    can't reach it and its fix is the widget's package's; the page's own box beside it,
    cut off the same way, is not."""
    row = "lint → build → unit tests → integration tests → package → release"
    source = leaf_page(
        "Built row",
        f"""<h1>Built row</h1>
<stage-row id="stages"></stage-row>
<div id="own" class="cut">{row}</div>""",
        head=f"""<style>.cut {{ overflow: hidden; white-space: nowrap; font-size: 2rem }}
stage-row {{ display: block }}</style>
<script type="module">
customElements.define('stage-row', class extends HTMLElement {{
  connectedCallback() {{
    const built = document.createElement('div');
    built.className = 'cut';
    built.textContent = {row!r};
    this.replaceChildren(built);
  }}
}});
</script>""",
    )
    page = open_page(browser, serve(source))
    page.set_viewport_size({"width": 400, "height": 800})
    findings = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    assert sorted(
        (f["at"], f.get("built", False))
        for f in findings
        if f["code"] == "clipped-content"
    ) == [("<div id=own>", False), ("<div> in <stage-row id=stages>", True)], findings


def test_display_contents_overflow_clip_neither_clips_nor_hides_outer_clip(
    browser, serve
):
    """A `display: contents` element generates no box so its `overflow: clip` cannot
    clip its descendants (no false `clipped-out` / `clipped-control`) and must not hide
    a genuine clipping ancestor above it."""
    source = leaf_page(
        "Boxless overflow clip",
        """<h1>Boxless overflow clip</h1>
<div id="boxless-free" style="display: contents; overflow: clip">
  <p id="free-text">Visible words through boxless wrapper.</p>
  <button id="free-btn" type="button">Visible button</button>
</div>
<div id="real-clip" style="width: 120px; height: 60px; overflow: hidden">
  <div id="boxless-inside" style="display: contents; overflow: clip">
    <p id="really-cut" style="width: 240px; margin: 0">Hidden past real clip.</p>
    <button id="really-cut-btn" type="button" style="margin-left: 160px">Hidden button</button>
  </div>
</div>""",
    )
    page = open_page(browser, serve(source))
    page.evaluate(
        "() => document.querySelectorAll('#free-btn, #really-cut-btn').forEach(el => el.setAttribute('data-lf-offer', ''))"
    )
    misplaced = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    clipped_out = {f["at"] for f in misplaced if f["code"] == "clipped-out"}
    assert "<p id=free-text>" not in clipped_out, misplaced
    assert "<button id=free-btn>" not in clipped_out, misplaced
    assert "<p id=really-cut>" in clipped_out, misplaced

    clipped_ctrls = render_probes_model.evaluate_probe(page, "clippedControls")
    ctrl_ids = {f["id"] for f in clipped_ctrls if f["code"] == "clipped-control"}
    assert "free-btn" not in ctrl_ids, clipped_ctrls
    assert "really-cut-btn" in ctrl_ids, clipped_ctrls


def test_a_question_spanning_its_block_is_a_breakout(browser, serve):
    """A question holding a wide block keeps it inside the ring. Boxes pulled or
    sized past the actual page edge remain render-check findings: each is past the
    column, and a box pulled off the leading edge, which no scroll reaches, is also
    clipped out. A box sized past only the trailing edge is reached by the root's
    sideways scroll, so it is not clipped out."""
    item = """<lf-group id="{id}" label="Which one?"><h2 id="{id}-h">Which one?</h2>
  <figure data-width="wide"><p>Evidence the room holds.</p></figure>
  <lf-options id="{id}-o"><lf-option id="{id}-a">This one</lf-option></lf-options>
</lf-group>"""
    source = leaf_page(
        "Reaching past the column",
        f"""
<h1>Reaching past the column</h1>
<style>#sized-ask {{ max-width: 36rem; }}</style>
<p>Prose sets the column.</p>
{item.format(id="ask")}
{item.format(id="sized-ask")}
<div id="bare" style="margin: 0 -600px; padding: 0 600px; text-indent: -600px">Out.</div>
<div id="tinted" style="margin: 0 -600px; padding: 0 600px; background: #eee">Tint.</div>
<div id="sized" style="width: calc(100% + 600px); background: #eee; --lf-block-frame: 1">
  <figure data-width="wide"><p>Evidence that fills the box.</p></figure>
</div>
""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    grown = page.evaluate("""() => {
      const ask = document.getElementById('ask').getBoundingClientRect();
      const prose = document.querySelector('main > p').getBoundingClientRect();
      return ask.right - prose.right;
    }""")
    misplaced = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    page.close()

    assert grown > 100, (
        "the question never spanned its block, so nothing here was tested"
    )
    found = sorted((m["code"], m["at"]) for m in misplaced)
    assert found == [
        ("clipped-out", "<div id=bare>"),
        ("clipped-out", "<div id=tinted>"),
        ("past-column", "<div id=bare>"),
        ("past-column", "<div id=sized>"),
        ("past-column", "<div id=tinted>"),
    ], misplaced


def test_an_item_its_content_holds_past_the_column_is_told_to_drop_its_minimum(
    browser, serve
):
    """A flex or grid item is no narrower than its content by default, so a box that
    scrolls sideways inside one widens it past a phone's column, and the box beside it
    with it. The finding on a flex or grid item whose minimum is still `auto` offers
    `min-width: 0` first and keeps the other remedies after it; a box the page sized,
    and an item whose minimum the page set, are offered only the other remedies.
    Non-replaced inline elements and non-root SVG descendants carry `kind` so their
    remedy matches what applies to them (distinguishing an inline element widened by an
    atomic child from text wrapping), while root `<svg>` and replaced elements stay
    untagged."""
    line = '<div style="overflow-x: auto"><span style="white-space: nowrap">' + (
        "2026-11-05T13:04:22Z INFO worker-7 shipped batch 4412 to the export bucket"
        "</span></div>"
    )
    source = leaf_page(
        "Held out by their content",
        f"""<h1>Held out by their content</h1>
<div class="row"><div id="flexed"><h2>Log</h2>{line}</div><p id="beside">Beside it.</p></div>
<div class="tracks"><div id="tracked">{line}</div><p id="track-beside">Beside it.</p></div>
<div class="row"><div id="minimum">An item whose minimum the page set.</div></div>
<div id="sized" style="width: 600px">A box the page sized past the column.</div>
<p id="alerts"><a id="long-link" href="https://example.com" style="white-space: nowrap">
  https://example.com/a-very-long-unwrapped-link-segment-past-the-column-edge</a></p>
<p><a id="nowrap-child" href="#"><code style="white-space: nowrap">unbroken-token-inside-inline-code-past-the-column-edge-here</code></a></p>
<p><a id="link-with-icon" href="#" style="white-space: nowrap">https://example.com/unwrapped-link-with-a-trailing-icon-past-column <svg width="14" height="14"></svg></a></p>
<div style="display: contents"><a id="contents-link" href="#" style="white-space: nowrap">https://example.com/unwrapped-link-inside-display-contents-past-col <svg width="14" height="14"></svg></a></div>
<p><a id="img-link" href="#"><img style="width: 900px; height: 20px; max-width: none"></a></p>
<p><span id="inline-block-wrap"><span style="display: inline-block; width: 900px">x</span></span></p>
<p><a id="nested-atomic" href="#"><span style="display: inline"><canvas width="900" height="20" style="max-width: none; width: 900px"></canvas></span></a></p>
<svg id="diagram" width="200" height="40" viewBox="0 0 200 40" style="overflow: visible">
  <text id="edge-label" x="180" y="24">Label sticking far past the column edge</text>
</svg>
<svg id="wide-svg" width="900" height="20" style="max-width: none; width: 900px"></svg>
<canvas id="wide-canvas" width="900" height="20" style="max-width: none; width: 900px"></canvas>""",
        head="<style>.row { display: flex; gap: 16px; }"
        " .tracks { display: grid; grid-template-columns: auto 1fr; gap: 16px; }"
        " #minimum { min-width: 600px; }</style>",
    )
    page = open_page(browser, serve(source))
    resized(page, 390, 844)
    misplaced = render_probes_model.evaluate_probe(page, "misplacedBoxes")
    past = {m["at"]: m for m in misplaced if m["code"] == "past-column"}
    assert {
        at: (m.get("item"), m.get("kind"), m.get("child")) for at, m in past.items()
    } == {
        "<div id=flexed>": ("flex", None, None),
        "<p id=beside>": ("flex", None, None),
        "<div id=tracked>": ("grid", None, None),
        "<p id=track-beside>": ("grid", None, None),
        "<div id=minimum>": (None, None, None),
        "<div id=sized>": (None, None, None),
        "<a id=long-link>": (None, "inline", None),
        "<a id=nowrap-child>": (None, "inline", None),
        "<a id=link-with-icon>": (None, "inline", None),
        "<a id=contents-link>": (None, "inline", None),
        "<a id=img-link>": (None, "inline-child", "<img> in <a id=img-link>"),
        "<span id=inline-block-wrap>": (
            None,
            "inline-child",
            "<span> in <span id=inline-block-wrap>",
        ),
        "<a id=nested-atomic>": (
            None,
            "inline-child",
            "<canvas> in <a id=nested-atomic>",
        ),
        "<text id=edge-label>": (None, "svg-child", None),
        "<svg id=wide-svg>": (None, None, None),
        "<canvas id=wide-canvas>": (None, None, None),
    }, misplaced
    offered = str(Finding.read(past["<div id=flexed>"]))
    assert offered.index("min-width: 0") < offered.index('data-width="wide"'), offered
    assert "min-width: 0" not in str(Finding.read(past["<div id=sized>"]))


def test_page_scrolls_names_deepest_unclipped_overflowing_elements(
    browser, serve, subtests
):
    """When the root scrollport overflows sideways, `geometryReading` names up to three
    deepest unclipped page elements reaching past its scrollable edge (crossing open
    shadow roots and reading overflowing direct text), ignoring children clipped inside
    a scroller, viewport-fixed elements, SVG/foreignObject ink overflow, and
    leading-edge overhang. Clean widths omit `widest`, and `rootOverflow` stays a plain
    integer."""
    nowrap = "unbroken-overflow-token-" * 4
    source = leaf_page(
        "Sideways culprits",
        f"""<h1>Sideways culprits</h1>
<div id="scroller" style="overflow-x: auto; width: 100%">
  <div id="clipped-huge">Inside a scroller.</div>
</div>
<div id="pinned-wide">Fixed to the viewport.</div>
<div id="leading-off">Past the leading edge.</div>
<svg id="ink-svg" width="200" height="40" viewBox="0 0 200 40" style="overflow: visible">
  <text id="svg-ink" x="1500" y="24">SVG ink overflow</text>
  <foreignObject x="0" y="0" width="200" height="40" style="overflow: visible">
    <div id="foreign-ink" style="width: 1600px">ForeignObject ink overflow</div>
  </foreignObject>
</svg>
<x-overflow-cap id="cap"></x-overflow-cap>
<div id="padded-wrap"><div id="deep-child">Deep child.</div></div>
<p id="nowrap-line">{nowrap}</p>
<div id="fourth-spill">Fourth smaller spill.</div>""",
        head="""<style>
#pinned-wide { position: fixed; top: 0; left: 0; }
@media (max-width: 600px) {
  #clipped-huge { width: 2400px; }
  #pinned-wide { left: 500px; width: 2000px; }
  #leading-off { margin-left: -1500px; width: 200px; }
  #padded-wrap { display: inline-block; padding-right: 20px; }
  #deep-child { width: 900px; }
  #nowrap-line { white-space: nowrap; width: 100%; }
  #fourth-spill { width: 420px; }
}
</style>
<script type="module">
customElements.define("x-overflow-cap", class extends HTMLElement {
  connectedCallback() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      @media (max-width: 600px) {
        .clip { overflow-x: auto; width: 100%; }
        #shadow-clipped { width: 3000px; }
        #capture-lines { width: 1100px; margin: 0; }
      }
    </style>
    <div class="clip"><div id="shadow-clipped">Clipped in shadow.</div></div>
    <div><pre id="capture-lines">capture</pre></div>`;
  }
});
</script>""",
    )
    page = open_page(browser, serve(source, packages=()))
    clean = render_probes_model.evaluate_probe(page, "geometryReading", [])
    assert clean["overflow"] == 0 and "widest" not in clean, clean

    resized(page, 390, 844)
    reading = render_probes_model.evaluate_probe(page, "geometryReading", [])
    overflow = root_overflow(page)
    assert isinstance(overflow, int) and overflow == reading["overflow"] > 0
    widest = reading["widest"]
    assert [entry["at"] for entry in widest] == [
        "<pre id=capture-lines>",
        "<div id=deep-child>",
        "<p id=nowrap-line>",
    ], widest
    assert widest[0]["past"] >= widest[1]["past"] >= widest[2]["past"] > 0, widest

    with subtests.test("scrolled away from zero keeps the same reach"):
        page.evaluate("() => window.scrollTo({ left: 120, behavior: 'instant' })")
        scrolled = render_probes_model.evaluate_probe(page, "geometryReading", [])
        assert scrolled["widest"] == widest, (scrolled["widest"], widest)

    with subtests.test("rtl reports the left scrollable edge and fixed in transform"):
        rtl_source = leaf_page(
            "RTL spill",
            """<h1>RTL spill</h1>
<div id="rtl-right" style="margin-right: -1500px; width: 200px">Leading edge.</div>
<div id="rtl-left" style="width: 900px">Scrollable edge.</div>
<div style="transform: translateX(0)">
  <div id="fixed-in-transform" style="position: fixed; right: 0; width: 700px">Fixed.</div>
</div>""",
        ).replace("<html", '<html dir="rtl"', 1)
        rtl_page = open_page(browser, serve(rtl_source, packages=()))
        resized(rtl_page, 390, 844)
        rtl_reading = render_probes_model.evaluate_probe(
            rtl_page, "geometryReading", []
        )
        assert rtl_reading["overflow"] > 0, rtl_reading
        assert [e["at"] for e in rtl_reading["widest"]] == [
            "<div id=rtl-left>",
            "<div id=fixed-in-transform>",
        ], rtl_reading["widest"]


def test_the_covered_words_gate_still_reads_a_control_in_the_flow(browser, serve):
    """The other half of the exemption above, put back as a bug: a control the widget
    hangs out of the flow is answered for, and one standing in the flow is an element in the margin
    like any other. Written against a control the page positions itself, because the
    predicate is the computed position rather than any widget's name.

    `relative` is the case it is written for, being the near-miss that reads as
    positioned and is not: the box keeps its place in the flow and is painted offset
    from it, so a control nudged a pixel would have carried the whole exemption with it
    had the predicate been everything that isn't static."""
    covering = LONG_PAGE.replace(
        "</main>",
        "<p id='under'>A paragraph with something standing on it.</p>"
        "<span role='button' id='over' style='position: relative;"
        " display: block; margin-top: -28px'>Covering words</span>\n</main>",
    )
    page = open_page(browser, serve(covering))
    page.locator("#over").evaluate(
        "element => element.setAttribute('data-lf-offer', '')"
    )
    page.locator("#under").scroll_into_view_if_needed()
    covered = render_probes_model.evaluate_probe(page, "coveredWords")
    page.close()
    assert [
        f
        for f in covered
        if {f["at"], f["under"]} == {"<p id=under>", "<span id=over>"}
    ], f"a control the page put in the flow covered a paragraph unreported: {covered}"


def test_the_covered_words_gate_reads_a_cover_between_the_first_and_last_words(
    browser, serve
):
    """The reading compares each run of words only with the runs whose boxes overlap
    it in height, found by going down the page rather than through the document, so
    words the page writes far apart and draws in one place still meet: here its last
    paragraph, lifted over its first."""
    covering = LONG_PAGE.replace(
        "</main>",
        "<p id='over' style='position: relative'>Covering words</p>\n</main>",
    )
    page = open_page(browser, serve(covering))
    page.evaluate("""() => {
        const over = document.getElementById('over');
        const first = document.getElementById('p0').getBoundingClientRect().top;
        over.style.top = `${first - over.getBoundingClientRect().top}px`;
    }""")
    covered = render_probes_model.evaluate_probe(page, "coveredWords")
    assert [
        f for f in covered if {f["at"], f["under"]} == {"<p id=p0>", "<p id=over>"}
    ], f"a cover between the page's first and last words went unreported: {covered}"


def test_the_covered_words_gate_skips_bare_text_in_a_closed_shadow_disclosure(
    browser, serve
):
    """The host has a visible box even when its slotted text sits in a closed body."""
    source = leaf_page(
        "Worker disclosure",
        "<h1>Worker disclosure</h1>"
        '<div id="worker">Remit inside the disclosure.</div>'
        '<p id="following" style="margin: 0">Words following the worker.</p>',
    )
    page = open_page(browser, serve(source))
    page.locator("#worker").evaluate("""worker => {
      worker.attachShadow({mode: 'open'}).innerHTML =
        '<details><summary>Worker</summary><slot></slot></details>';
    }""")

    def remit_overlaps(**options):
        return [
            finding
            for finding in render_probes_model.evaluate_probe(
                page, "coveredWords", options
            )
            if {finding["at"], finding["under"]}
            == {"<div id=worker>", "<p id=following>"}
        ]

    # Chromium can supply rectangles for the bare text even while its slot is hidden.
    assert remit_overlaps(holdHidden=False)
    assert remit_overlaps() == []


def test_the_syntax_probe_reports_code_the_user_cannot_tell_from_its_block(
    browser, serve
):
    """The syntax probe checks native token paint on each background, a diff's included.

    A theme may use surrounding ink for a comment; contrast still catches
    faint keywords, strings on tinted code lines, and numbers in dark diff lines.
    Identically styled names on the same background have different inherited inks,
    so a readable earlier name must not hide the later faint palette override.
    Population assertions prove every faulty surface was actually tokenized.
    """
    page = open_page(browser, serve(CODE_FAULT_PAGE))
    population = page.evaluate(
        """() => {
          const highlightVars = (root) => {
            const vars = new Set();
            for (const [name, highlight] of CSS.highlights) {
              if (!name.startsWith('lf-syntax-')) continue;
              for (const range of highlight)
                if (root.contains(range.startContainer))
                  vars.add(`var(--lf-${name.slice('lf-syntax-'.length)})`);
            }
            return [...vars].sort();
          };
          const snippetComment = document.querySelector('#code-diff [data-lf-syn][style*="syn-comment"]');
          return {
            document: highlightVars(document.querySelector('#snippet')),
            documentSpans: document.querySelectorAll('#snippet [data-lf-syn]').length,
            diff: [...new Set([...document.querySelector('#code-diff')
              .querySelectorAll('[data-lf-syn]')].map(span => span.style.color))].sort(),
            comment: getComputedStyle(snippetComment).fontStyle,
            names: ['#snippet', '#snippet-faint-name'].map(selector => {
              const block = document.querySelector(selector);
              const range = [...CSS.highlights.get('lf-syntax-syn-name')]
                .find(r => block.contains(r.startContainer)
                  && r.startContainer.data.slice(r.startOffset, r.endOffset) === 'ceiling');
              const holder = range.startContainer.parentElement;
              return {
                style: 'color: var(--lf-syn-name);',
                ink: getComputedStyle(holder, '::highlight(lf-syntax-syn-name)').color,
                background: getComputedStyle(block).backgroundColor,
              };
            }),
          };
        }"""
    )
    syntax = unread_syntax(page)
    page.close()
    assert population["documentSpans"] == 0, population
    assert {
        "var(--lf-syn-comment)",
        "var(--lf-syn-keyword)",
        "var(--lf-syn-string)",
    } <= set(population["document"]), population
    assert "var(--lf-syn-number)" in population["diff"], population
    assert population["comment"] == "normal", population
    readable, faint = population["names"]
    assert readable["style"] == faint["style"], population
    assert readable["background"] == faint["background"], population
    assert readable["ink"] != faint["ink"], population

    assert len(syntax) == 4, syntax
    for appearance, color in (
        ("light", "keyword"),
        ("light", "string"),
        ("light", "name"),
        ("dark", "number"),
    ):
        assert any(
            scheme == appearance
            and finding.values["style"].startswith(f"color: var(--lf-syn-{color});")
            and finding.values["ratio"] < 4.5
            for scheme, finding in syntax
        ), syntax

    page = open_page(browser, serve(CODE_CONTROL_PAGE))
    population = page.evaluate(
        """() => {
          const snippet = document.querySelector('#snippet');
          let docTokens = 0;
          for (const [name, highlight] of CSS.highlights)
            if (name.startsWith('lf-syntax-'))
              for (const range of highlight)
                if (snippet.contains(range.startContainer)) docTokens++;
          return {
            document: docTokens,
            diff: document.querySelectorAll('#default-diff [data-lf-syn]').length,
          };
        }"""
    )
    assert population["document"] > 0 and population["diff"] > 0, population
    assert unread_syntax(page) == []


def test_an_authored_project_widget_loads_through_the_real_layer(
    browser, serve, tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    add_test_widget(tmp_path / ".leaf", "lf-callout", upgrade=True)
    widgets = tmp_path / ".leaf" / "widgets"
    (widgets / "callout-label.js").write_text(
        'export const label = "project-owned helper";\n'
    )
    module = widgets / "lf-callout.js"
    source = module.read_text()
    runtime_import = 'import { defineWidget, drawAuthored, drawRoot, widgetProps } from "/runtime/effect-widget.js";'
    assert source.count(runtime_import) == 1
    source = source.replace(
        runtime_import,
        runtime_import + '\nimport { label } from "./callout-label.js";',
    )
    starter = "view: (h) => drawRoot(h, (root) => root.children(drawAuthored(h, h.props.children ?? []))),"
    assert source.count(starter) == 1
    module.write_text(
        source.replace(
            starter,
            'view: (h) => drawRoot(h, (root) => root.attr("data-helper", label).children(drawAuthored(h, h.props.children ?? []))),',
        )
    )

    url = serve(CUSTOM_WIDGET_PAGE, packages=(*EXAMPLE_PACKAGES, "./.leaf"))
    page = open_page(browser, url)
    widget = page.locator("#custom-note")
    expect(widget).to_have_attribute("data-helper", "project-owned helper")
    assert widget.evaluate(
        "(el) => ({display: getComputedStyle(el).display, "
        "border: getComputedStyle(el).borderTopWidth})"
    ) == {"display": "block", "border": "1px"}


def test_the_layer_traps_no_margin_in_the_panel_it_draws(browser, serve):
    """The trapped-margin reading, asked about the layer's own panel.

    It asks computed styles rather than boxes, so it reaches the runtime's chrome, and
    it reads the panel open, where a trapped margin is one somebody can see. The
    control comes first: a rule that traps one inside the panel has to be found, or a
    clean result is only a reading that never arrived. A page is served rather than a
    bare fixture because the panel has to be holding something for its boxes to exist,
    and a seeded example is the corpus's own thread. The log has to hold an
    anchored comment, not merely exist: the planted rule traps its margin against a
    thread's first message, so a page whose log carries only widget events opens the
    panel on nothing and reports the control as missing."""

    def anchored(source):
        log = seed_log(source)
        return [
            event["id"]
            for event in (read_event_lines(log) if log.exists() else [])
            if event.get("kind") == "comment" and event.get("anchor")
        ]

    seeded = [path for path in authored_sources() if anchored(path)]
    assert seeded, (
        "no corpus source ships a log holding an anchored comment, so the panel would "
        "open on nothing"
    )
    page = open_page(browser, serve(seeded[0]))
    resized(page, 1280, 900)
    [thread] = anchored(seeded[0])[:1]
    open_panel_thread(page, thread)

    # The control. A thread's own box draws its inset, and a first block reserving a
    # margin against a neighbour it hasn't got is exactly what the reading names.
    # Weighted, because the layer's own rules are scoped to .lf-chrome and @scope
    # proximity settles a tie an equal selector would otherwise lose here.
    page.evaluate(
        """() => {
             const s = document.createElement('style');
             s.id = 'trap';
             s.textContent =
               '.lf-floating-panel .lf-msg-body { padding-top: 8px !important }'
               + '.lf-floating-panel .lf-msg-body > :first-child'
               + ' { margin-block-start: 9px !important }';
             document.head.append(s);
           }"""
    )
    found = render_probes_model.evaluate_probe(page, "trappedMargins")
    planted = [t for t in found if t["chrome"]]
    assert planted, (
        "a margin trapped inside the panel went unreported, so this reading is not "
        "reaching the layer at all and a clean result below would mean nothing"
    )
    page.evaluate("() => document.getElementById('trap').remove()")

    trapped = [
        t
        for t in render_probes_model.evaluate_probe(page, "trappedMargins")
        if t["chrome"]
    ]
    assert trapped == [], "the layer traps a margin in its own chrome: " + "; ".join(
        f"<{t['tag']} class={t['cls']!r}> draws {t['drawn']:g}px of inset and "
        f"shows {t['drawn'] + t['margin']:g}px {t['edge']} its <{t['child']}>"
        for t in trapped
    )


def test_a_code_frame_trims_the_note_on_its_last_line(browser, serve):
    """A line note may be the framed pre's last child. Its bottom margin then belongs
    inside the code frame just as it does between lines; leaving the rendered pre
    unmarked made the reading report the layer's own six-pixel reservation."""
    page = open_page(browser, serve(CODE_PAGE.replace('at="2"', 'at="4"')))
    trapped = render_probes_model.evaluate_probe(page, "trappedMargins")
    assert not [
        finding
        for finding in trapped
        if finding["tag"] == "pre" and not finding["chrome"]
    ], trapped


def test_scrollbar_clearance_reads_generic_content_and_open_shadow_words(
    browser, serve, tmp_path, monkeypatch
):
    """An author's scrolling strip needs room for the overlay bar just as code does.

    Controls, ordinary text flow, and words a widget puts in its open shadow tree
    all reach the same check. Fitting content and an intentionally hidden bar do not.
    Adding block-end room preserves both horizontal overflow and keyboard access.
    """
    monkeypatch.chdir(tmp_path)
    add_test_widget(tmp_path / ".leaf", "lf-callout", upgrade=True)
    registry_path = tmp_path / ".leaf" / "registry.json"
    entries = json.loads(registry_path.read_text())
    entries["lf-callout"].pop("verbatim")
    entries["lf-callout"]["shadow"] = True
    registry_path.write_text(json.dumps(entries, indent=2))
    (tmp_path / ".leaf" / "widgets" / "lf-callout.js").write_text(
        'import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";\n'
        'import { defineWidget, drawRoot, sourceText, widgetProps } from "/runtime/effect-widget.js";\n'
        'import { shadowStage } from "/runtime/widget-api.js";\n'
        'const StageSpan = Mount.make("test/ClearanceCallout", { args: { text: Schema.String } }, (host, initial) =>\n'
        "  Effect.sync(() => {\n"
        "    const content = document.createElement('span');\n"
        "    content.textContent = initial.text;\n"
        "    shadowStage(host, [content]);\n"
        "    return Component.noop;\n"
        "  }),\n"
        ");\n"
        "const Callout = Html.component({\n"
        '  name: "ClearanceCallout",\n'
        "  props: Schema.Struct(widgetProps),\n"
        "  model: Schema.Null,\n"
        "  message: Schema.Never,\n"
        "}).make({\n"
        "  init: () => null,\n"
        "  update: {},\n"
        "  view: (h) =>\n"
        "    drawRoot(h, (root) =>\n"
        '      root.onMount(StageSpan({ text: (h.props.children ?? []).map(sourceText).join("") })),\n'
        "    ),\n"
        "});\n"
        'export default defineWidget("lf-callout", Callout);\n'
    )
    wide = "sideways words " * 30
    source = leaf_page(
        "Scrollbar room",
        '<h1 id="t">Reading a scrolling box</h1>'
        '<div id="strip"><button>First choice</button><button>Middle choice</button>'
        "<button>Last choice</button></div>"
        f'<div id="flow"><span>{wide}</span><span>{wide}</span>'
        f"<span>{wide}</span></div>"
        f'<div id="shadow"><lf-callout id="words">{wide}</lf-callout></div>'
        f'<div id="raw-words">{wide}</div>'
        '<div id="slotted"><div id="slot-host" style="display: block; width: 600px">'
        '<button style="display: block; width: 600px; height: 40px; margin: 0">Slotted choice</button>'
        '<p style="height: 100px; margin: 0">Hidden words below the clip</p></div></div>'
        '<div id="fits">Short words</div>'
        f'<div id="hidden">{wide}</div>',
        head="""<style>
          #strip, #flow, #shadow, #raw-words, #slotted, #fits, #hidden {
            box-sizing: content-box; width: 240px; overflow: auto;
            padding: 0; border: 0; margin-block: 20px; line-height: 20px;
            white-space: nowrap;
          }
          #strip { display: flex; }
          #strip button { flex: 0 0 180px; height: 40px; margin: 0; }
          #flow { height: 40px; }
          #flow span { display: block; }
          #hidden { scrollbar-width: none; }
          #shadow lf-callout { display: inline; padding: 0; border: 0; margin: 0; }
        </style>""",
    )
    page = open_page(browser, serve(source, packages=(*EXAMPLE_PACKAGES, "./.leaf")))
    page.evaluate(
        """() => {
          const raw = document.getElementById('raw-words');
          raw.attachShadow({mode: 'open'}).append(document.createTextNode(raw.textContent));
          raw.textContent = '';
          document.getElementById('slot-host').attachShadow({mode: 'open'}).innerHTML =
            '<div style="height: 40px; overflow: hidden; line-height: 20px"><slot></slot></div>';
        }"""
    )
    before = page.evaluate(
        """() => Object.fromEntries(['strip', 'flow', 'shadow', 'raw-words', 'slotted', 'fits', 'hidden'].map(id => {
          const box = document.getElementById(id);
          return [id, {width: box.scrollWidth, scrolls: box.scrollWidth > box.clientWidth,
                       vertical: box.scrollHeight > box.clientHeight}];
        }))"""
    )
    assert all(
        before[name]["scrolls"]
        for name in ("strip", "flow", "shadow", "raw-words", "slotted", "hidden")
    ), before
    assert before["flow"]["vertical"], before
    assert not before["fits"]["scrolls"], before
    assert page.locator("#words").evaluate("el => el.textContent") == ""
    assert page.locator("#raw-words").evaluate(
        "el => el.shadowRoot.lastChild.nodeType === Node.TEXT_NODE && "
        "el.shadowRoot.lastChild.parentElement === null"
    )

    findings = render_probes_model.evaluate_probe(page, "scrollbarClearance")
    assert {finding["at"] for finding in findings} == {
        "<div id=strip>",
        "<div id=flow>",
        "<div id=shadow>",
        "<div id=raw-words>",
        "<div id=slotted>",
    }, findings
    assert all(finding["clear"] < finding["required"] == 15 for finding in findings), (
        findings
    )

    page.locator("#strip").evaluate("box => { box.style.visibility = 'hidden'; }")
    hidden = render_probes_model.evaluate_probe(page, "scrollbarClearance")
    page.locator("#strip").evaluate("box => { box.style.visibility = ''; }")
    assert not any(finding["at"] == "<div id=strip>" for finding in hidden), hidden

    page.add_style_tag(
        content="#strip { transform: scale(.5); transform-origin: top left; }"
    )
    scaled = render_probes_model.evaluate_probe(page, "scrollbarClearance")
    assert any(finding["at"] == "<div id=strip>" for finding in scaled), scaled

    page.add_style_tag(
        content="#strip, #flow, #shadow, #raw-words, #slotted { padding-bottom: 15px; }"
    )
    page.locator("#flow").evaluate("box => { box.scrollTop = box.scrollHeight; }")
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []
    page.add_style_tag(content="#strip { transform: scale(2); }")
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []
    page.add_style_tag(content="#strip { transform: none; }")
    page.get_by_role("button", name="Middle choice").press("Shift+Tab")
    expect(page.get_by_role("button", name="First choice")).to_be_focused()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    last = page.get_by_role("button", name="Last choice")
    expect(last).to_be_focused()
    assert last.evaluate("el => el.matches(':focus-visible')")
    # Native focus scrolling can finish after focus arrives (notably on macOS).
    # Read the clearance once the keyboard destination has actually come into view.
    page.wait_for_function(
        """() => {
          const box = document.getElementById('strip');
          return box.lastElementChild.getBoundingClientRect().right <=
                 box.getBoundingClientRect().right + 1;
        }"""
    )
    reached = last.evaluate(
        """el => {
          const box = el.parentElement, rect = box.getBoundingClientRect();
          const control = el.getBoundingClientRect();
          return {left: box.scrollLeft, visible: control.right <= rect.right + 1,
                  clear: rect.bottom - control.bottom};
        }"""
    )
    assert reached["left"] > 0 and reached["visible"], reached
    assert reached["clear"] >= 15, reached
    assert render_probes_model.evaluate_probe(page, "scrollbarClearance") == []
    assert page.evaluate(
        "() => Object.fromEntries(['strip', 'flow', 'shadow', 'raw-words', 'slotted', 'fits', 'hidden']"
        ".map(id => [id, document.getElementById(id).scrollWidth]))"
    ) == {name: reading["width"] for name, reading in before.items()}


def test_a_table_keeps_its_columns_natural_width_wherever_it_stands(browser, serve):
    """A table's rows are as wide as its columns hold wherever it stands: bare in the
    column, in a panel, in a figure granted the page's room, granted the room itself,
    which is a limit rather than a size, and in a question, even a question inside the granted
    figure. Spreading the columns over a frame worked in Chrome alone, since Firefox
    never widens a table's grid to its caption. One granted room stands where the prose
    starts. A table too wide for the wide room still scrolls inside it, and its section
    reaches round it.
    Code in a cell is set relative to the cell's text rather than at the chip size."""
    page = open_page(browser, serve(FRAMED_TABLES_PAGE))
    measured = page.evaluate(
        """() => {
        const inner = (box) => {
            const r = box.getBoundingClientRect(), s = getComputedStyle(box);
            return r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
        };
        const rowEnd = (t) => t.querySelector('tr:last-child').getBoundingClientRect().right;
        const bare = document.querySelector('#bare'), framed = document.querySelector('#framed');
        const wide = document.querySelector('#wide-framed');
        const cell = framed.querySelector('td'), code = cell.querySelector('code');
        const own = document.querySelector('#allocated');
        const asked = ['asked-table', 'figure-asked-table'].map(id => {
            const table = document.getElementById(id);
            return {short: Math.round(inner(table.parentElement) - rowEnd(table)),
                    scrolls: table.scrollWidth - table.clientWidth};
        });
        const allocated = ['figure-table'].map(id => {
            const table = document.getElementById(id);
            return Math.round(inner(table) - rowEnd(table));
        });
        return {
            allocated,
            framedShort: Math.round(inner(framed.parentElement) - rowEnd(framed)),
            bareShort: Math.round(inner(bare.parentElement) - rowEnd(bare)),
            ownShort: Math.round(inner(own) - rowEnd(own)),
            ownStart: Math.round(own.querySelector('tr').getBoundingClientRect().left
                - bare.querySelector('tr').getBoundingClientRect().left),
            asked,
            wideScrolls: wide.scrollWidth - wide.clientWidth,
            wideInside: Math.round(wide.parentElement.getBoundingClientRect().right
                - wide.getBoundingClientRect().right),
            codeRatio: parseFloat(getComputedStyle(code).fontSize)
                / parseFloat(getComputedStyle(cell).fontSize),
        };
    }"""
    )
    assert measured["framedShort"] > 100, measured
    assert all(short > 100 for short in measured["allocated"]), measured
    assert measured["bareShort"] > 100, "the bare table fills its column"
    assert measured["ownShort"] > 100 and measured["ownStart"] == 0, measured
    assert all(a["short"] > 100 and a["scrolls"] == 0 for a in measured["asked"]), (
        measured
    )
    assert measured["wideScrolls"] > 0 and measured["wideInside"] >= 0, measured
    assert measured["codeRatio"] == pytest.approx(0.9, abs=0.01), measured
    assert root_overflow(page) == 0


def test_a_breakout_table_without_the_reading_face_keeps_its_columns_width(
    browser, serve
):
    """On a page that takes no theme, a table marked `data-width="wide"` keeps the
    browser's table and is as wide as its columns need, standing where the prose
    starts. The breakout's 100% spread two one-word columns across the whole wide
    track."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Breakout tables",
                '<p id="prose">The prose column.</p>'
                '<table id="short" data-width="wide">'
                "<tr><th>Key</th><th>Value</th></tr><tr><td>name</td><td>leaf</td></tr>"
                "</table>",
            ),
            reading=False,
        ),
    )
    measured = page.evaluate(
        """() => {
        const prose = document.querySelector('#prose').getBoundingClientRect();
        const table = document.querySelector('#short');
        const row = table.querySelector('tr').getBoundingClientRect();
        return {display: getComputedStyle(table).display, row: row.width,
                column: prose.width, start: row.left - prose.left};
    }"""
    )
    assert measured["display"] == "table", measured
    assert measured["row"] < measured["column"] / 2, measured
    assert 0 <= measured["start"] <= 4, measured


def test_a_page_wider_than_the_window_scrolls_sideways_to_its_far_side(browser, serve):
    """On a page that takes no theme, a table keeps the browser's layout, so on a
    phone's window its last column stands past the right edge. The page scrolls sideways
    to it, as on the open web: a wheel over the table brings that column into view. Were
    the live root to clip sideways overflow, the wheel would move the page nowhere and
    the column could not be reached. `page check --render` still refuses such a page
    (`page-scrolls`)."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Shard runs",
                '<table id="runs" style="white-space: nowrap">'
                "<tr><th>Shard</th><th>Region</th><th>Started</th><th>Duration</th>"
                '<th>Status</th><th id="owner">Owner</th></tr>'
                "<tr><td>shard-a</td><td>us-east-1</td><td>2026-11-01 09:14</td>"
                "<td>14 min 05 s</td><td>passed</td><td>platform-team</td></tr>"
                "</table>",
                layout=None,
            ),
            reading=False,
        ),
    )
    resized(page, 390, 844)
    owner = """() => {
        const cell = document.querySelector('#owner').getBoundingClientRect();
        return {left: cell.left, right: cell.right,
                window: document.scrollingElement.clientWidth};
    }"""
    before = page.evaluate(owner)
    assert before["right"] > before["window"], f"the table fits the window: {before}"
    assert root_overflow(page) > 0
    page.locator("#runs td").first.hover()
    page.mouse.wheel(1000, 0)
    page.wait_for_function("scrollX > 0")
    scroll_settled(page, axis="x")
    after = page.evaluate(owner)
    assert after["left"] >= 0 and after["right"] <= after["window"] + 0.5, after


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_inline_code_in_a_table_keeps_its_words_whole_beside_prose(
    engine, request, serve
):
    """Inline `<code>` keeps `overflow-wrap: anywhere` in prose, tooltips, and flex/grid
    items, while table cells are excluded (`inline-face.css`) so automatic table layout
    measures code headers, multi-child row headings, and code data cells by their words
    instead of collapsing them to one letter per line beside a prose column. Holds across
    both themes and all three engines."""
    prose = (
        "Full-width bottom dock squeezes diff to 551 px (cuts lines 15-19, checks below "
        "fold); 16 px outer overflow when the footer pin pushes past 800 px; floating "
        "arrow covers decision header across every run in the comparison."
    )
    body = (
        '<p>Outside tables <code id="outside">very_long_identifier_name</code> keeps anywhere.</p>'
        '<table id="campaign"><thead><tr>'
        '<th>Leaf seed</th><th><code id="h-decisive">decisive</code></th>'
        '<th><code id="h-careful">careful</code></th><th>Recurring defects</th>'
        "</tr></thead><tbody>"
        '<tr><th scope="row"><code id="r-seed">t-b0</code> '
        '(<code id="r-sample">sample-onxb6ql_</code>)</th>'
        '<td><code id="c-score">Hc</code></td><td><code>Hc</code></td>'
        f"<td>{prose}</td></tr></tbody></table>"
        '<table id="options"><thead><tr>'
        "<th>Option</th><th>By</th><th>What it does</th></tr></thead><tbody>"
        '<tr><th scope="row"><code>plugin</code></th><td><code id="c-widget">lf-options</code></td>'
        f"<td>{prose}</td></tr>"
        '<tr><th scope="row"><code>output</code></th><td><code>lf-ask</code></td>'
        f"<td>{prose}</td></tr></tbody></table>"
        '<table id="long-sticky"><thead><tr>'
        "<th>Test</th><th>Status</th><th>Notes</th></tr></thead><tbody>"
        '<tr><th scope="row" id="sticky-long-th">'
        "<code>test_every_table_the_theme_sets_honestly_passes_the_gate_and_more_0</code></th>"
        f'<td id="sticky-long-val">ok</td><td>{prose}</td></tr></tbody></table>'
    )
    lines = """(c) => {
        const range = document.createRange();
        range.selectNodeContents(c.firstChild);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    }"""
    min_fragment = """(c, floor) => {
        const range = document.createRange();
        range.selectNodeContents(c.firstChild);
        return [...range.getClientRects()].every((r) => r.width >= floor);
    }"""
    for packages, reading in ((("ui",), False), ((), True)):
        page = open_page(
            request.getfixturevalue(engine),
            serve(
                leaf_page("Table code", f"<h1>Table code</h1>{body}"),
                packages=packages,
                reading=reading,
            ),
        )
        assert (
            page.locator("#outside").evaluate("(c) => getComputedStyle(c).overflowWrap")
            == "anywhere"
        )
        for width in (1280, 780):
            resized(page, width, 900)
            for cid in ("#h-decisive", "#h-careful", "#r-seed", "#c-score"):
                assert page.locator(cid).evaluate(lines) == 1, (packages, width, cid)
            assert page.locator("#r-sample").evaluate(min_fragment, 30), (
                packages,
                width,
                "sample-onxb6ql_ shredded mid-token",
            )
            assert page.locator("#c-widget").evaluate(min_fragment, 15), (
                packages,
                width,
                "lf-options shredded mid-word",
            )
            opt_lines = page.locator("#options th[scope=row] > code").evaluate_all(
                """(els) => els.map((c) => {
                    const range = document.createRange();
                    range.selectNodeContents(c.firstChild);
                    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
                })"""
            )
            assert opt_lines == [1, 1], (packages, width, opt_lines)
        resized(page, 390, 844)
        sticky_read = page.evaluate(
            """() => {
                const t = document.querySelector('#long-sticky');
                t.scrollLeft = t.scrollWidth;
                const tr = t.getBoundingClientRect();
                const th = document.querySelector('#sticky-long-th').getBoundingClientRect();
                const td = document.querySelector('#sticky-long-val').getBoundingClientRect();
                return {
                    clientW: t.clientWidth,
                    thW: Math.round(th.width),
                    thRight: Math.round(th.right - tr.left),
                    tdLeft: Math.round(td.left - tr.left),
                };
            }"""
        )
        assert sticky_read["thW"] < sticky_read["clientW"] / 2, (packages, sticky_read)
        assert sticky_read["tdLeft"] >= sticky_read["thRight"] - 1, (
            packages,
            sticky_read,
        )


def test_ui_tables_scroll_inside_themselves_in_column_flow_cards_and_workspaces(
    browser, serve
):
    """In the `ui` theme, every table scrolls sideways inside its own box (`display: block`)
    with a sticky caption and sticky leading row-name column — across column flow,
    contained cards (`<div>`), and `layout-workspace` — so wide tables and long unbroken
    `<code>` identifiers never widen the page. A page stretching a table to `width: 100%`
    can opt into native `display: table` in its own CSS."""
    cols = "".join(f"<th>Col {i}</th>" for i in range(1, 8))
    cells = "".join(f"<td>value_{i}_data</td>" for i in range(1, 8))
    col_page = open_page(
        browser,
        serve(
            leaf_page(
                "UI tables",
                "<h1>UI tables</h1>"
                '<section id="flow-sec"><table id="flow-tbl">'
                '<caption id="flow-cap">Service latency across regions</caption>'
                f"<thead><tr><th>Service</th>{cols}</tr></thead>"
                f'<tbody><tr><th scope="row" id="flow-row">checkout-api</th>{cells}</tr></tbody>'
                "</table></section>"
                '<div id="card-box" style="max-width:360px"><table id="card-tbl">'
                "<tbody><tr>"
                "<td><code>test_every_table_the_theme_sets_honestly_passes_the_gate_and_more</code></td>"
                "<td>Short note explaining what the card checks across viewports.</td>"
                "</tr></tbody></table></div>"
                '<div id="full-box"><table id="full-tbl" style="display:table;width:100%">'
                "<thead><tr><th>Check</th><th>Status</th></tr></thead>"
                "<tbody><tr><td>smoke</td><td>passed</td></tr></tbody></table></div>",
            ),
            packages=("ui",),
            reading=False,
        ),
    )
    for width in (390, 1280):
        resized(col_page, width, 844)
        card_read = col_page.evaluate(
            """() => {
                const card = document.querySelector('#card-tbl');
                const box = document.querySelector('#card-box');
                return {
                    display: getComputedStyle(card).display,
                    scrolls: card.scrollWidth > card.clientWidth,
                    fitsBox: card.getBoundingClientRect().width <= box.getBoundingClientRect().width + 1,
                };
            }"""
        )
        assert root_overflow(col_page) == 0, width
        assert card_read == {"display": "block", "scrolls": True, "fitsBox": True}, (
            width,
            card_read,
        )
    resized(col_page, 390, 844)
    col_read = col_page.evaluate(
        """() => {
            const flow = document.querySelector('#flow-tbl');
            const cap = document.querySelector('#flow-cap');
            const row = document.querySelector('#flow-row');
            const full = document.querySelector('#full-tbl');
            const fullBody = full.querySelector('tbody');
            const fullBox = document.querySelector('#full-box');
            flow.scrollLeft = flow.scrollWidth - flow.clientWidth;
            return {
                flowDisplay: getComputedStyle(flow).display,
                flowScrolls: flow.scrollWidth > flow.clientWidth,
                capVisibleAfterScroll:
                    cap.getBoundingClientRect().left >= flow.getBoundingClientRect().left - 1,
                rowPosition: getComputedStyle(row).position,
                fullDisplay: getComputedStyle(full).display,
                fullFillsBox:
                    Math.abs(fullBody.getBoundingClientRect().width - fullBox.getBoundingClientRect().width) <= 2,
            };
        }"""
    )
    assert col_read == {
        "flowDisplay": "block",
        "flowScrolls": True,
        "capVisibleAfterScroll": True,
        "rowPosition": "sticky",
        "fullDisplay": "table",
        "fullFillsBox": True,
    }, col_read

    ws_page = open_page(
        browser,
        serve(
            leaf_page(
                "UI workspace",
                "<header><h1>Workspace</h1></header>"
                '<div><table id="ws-tbl">'
                "<thead><tr><th>Check</th><th>Status</th></tr></thead>"
                "<tbody><tr><td>smoke</td><td>passed</td></tr></tbody></table></div>",
                layout="workspace",
            ),
            packages=("ui",),
            reading=False,
        ),
    )
    assert (
        ws_page.locator("#ws-tbl").evaluate("(t) => getComputedStyle(t).display")
        == "block"
    )


def test_the_render_check_measures_sideways_room_at_the_root_scrollport(browser, serve):
    """A narrow authored body is not the page's viewport. Its child can be wider than
    that body while still fitting on screen, so measuring body would invent sideways
    document overflow where the canonical root scrollport has none. Sized in vw, the page
    keeps that contrast at every width the gate reads, so `rootOverflow`, the gate's
    own reading, is asked at a desktop width and a narrow one."""
    source = leaf_page(
        "root scrollport width",
        """
<style>
body { width: 40vw; }
#wide-inside-window { width: 70vw; }
</style>
<h1>Capacity plan</h1>
<div id="wide-inside-window">This box still fits in the viewport.</div>
""",
    )

    page = open_page(browser, serve(source))
    for width, height in ((1200, 900), (540, 720)):
        resized(page, width, height)
        body = page.evaluate(
            "() => document.body.scrollWidth - document.body.clientWidth"
        )
        assert body > 0, f"the two candidate measurements do not diverge at {width}px"
        assert root_overflow(page) == 0, (width, body)


def test_label_size_reading_ignores_html_elements_inside_a_drawing(browser, serve):
    """An HTML template appended under SVG is not an SVG label, and an intentional small
    label downscaled by less than 15% does not trigger shrunk-labels advice; neither
    hides a genuinely downscaled SVG label beside it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Mixed drawing namespaces",
                '<svg id="drawing" viewBox="0 0 1000 100" '
                'style="width:250px;font-size:20px">'
                '<text x="10" y="30">SVG label</text><g></g></svg>'
                '<svg id="barely-scaled" viewBox="0 0 100 40" '
                'style="width:95px;font-size:8.2px">'
                '<text x="5" y="20">Small intentional</text></svg>',
            )
        ),
    )
    # An HTML <text> element appended under an SVG <g> is not an SVG label.
    page.locator("#drawing").evaluate("""drawing => {
      const label = document.createElement('text');
      label.textContent = 'HTML template content';
      drawing.querySelector('g').append(label);
    }""")
    reading = render_probes_model.evaluate_probe(page, "shrunkLabelReading")
    assert reading["threshold_px"] == 10
    [drawing] = reading["drawings"]
    assert drawing["at"] == "<svg id=drawing>"
    assert drawing["labels"] == 1
    assert drawing["words"] == "SVG label"
    assert drawing["set"] == 20
    assert drawing["drawn"] == 5


import pytest
from render_harness import (
    leaf_page,
)
