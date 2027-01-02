/** What the render gate behind `leaf page check --render` finds on a page. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Duration } from "effect";
import type * as WidgetVerbs from "../../../in_page/widget_verbs.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { addTestWidgetPackage, leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { evaluateProbe, openPage, rendered } from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { REPLY_HOST_PAGE, serveDrift } from "../projection/helpers.ts";
import {
  EXPECTED_STALL_MS,
  REPLAY_THROWS_PAGE,
  replayThrowsPackages,
  renderRevision,
  runPageCode,
} from "./helpers.ts";

const widgetVerbsInPage = inPage<typeof WidgetVerbs>("tests/in_page/widget_verbs.js");

/** Run `body` on `url` through a proxy that passes each of the server's answers on once
 *  `held` lets it. The gate reads around the page's routes, so only a proxy holds it. */
async function holdingAnswers<T>(
  url: string,
  held: (pathname: string) => Promise<unknown> | undefined,
  body: (url: string) => Promise<T>,
): Promise<T> {
  const target = new URL(url);
  const proxy = http.createServer((request, response) => {
    const { hostname: host, port } = target;
    const { url: reqPath, method, headers } = request;
    const passed = http.request(
      { host, port, path: reqPath, method, headers },
      async (answer) => {
        await held(new URL(reqPath!, target).pathname);
        response.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(response);
      },
    );
    passed.on("error", () => response.destroy());
    response.on("close", () => passed.destroy());
    request.pipe(passed);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  try {
    const proxied = new URL(url);
    proxied.port = String((proxy.address() as { port: number }).port);
    return await body(proxied.href);
  } finally {
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  }
}

test.use({ watchShifts: false });

/** The desktop window these specs open their own pages in. */
const WINDOW = { width: 1200, height: 900 };

/** Every bar in PREVIEW_SHIFTS_PAGE whose controls move, with what the advice measures
 *  (a `px` pair is a half-open `[min, below]` range) and words it says. Each other bar
 *  there holds still, or moves in a way the page may: below its controls, under scroll
 *  anchoring, in a dialog, a hidden panel, a submission form or a widget's own view. */
const SHIFTS: Readonly<
  Record<
    string,
    {
      readonly moved?: string;
      readonly px?: number | readonly [number, number];
      readonly direction?: string;
      readonly in_bar?: boolean;
      readonly label?: string;
      readonly words?: readonly string[];
    }
  >
> = {
  "<form id=jumping-form>": {
    moved: "<label id=cand-2-label>",
    px: 140,
    direction: "down",
    label: "Tall",
    in_bar: false,
    words: ["hold the preview's height across states"],
  },
  "<form id=below-form>": {
    px: 100,
    direction: "down",
    in_bar: true,
    words: ["place controls above the preview"],
  },
  "<form id=bar-shift-form>": {
    moved: "<button id=bar-neighbor>",
    px: [20, Infinity],
    direction: "right",
    in_bar: true,
    words: ["keep control sizes constant"],
  },
  "<form id=bold-shift-form>": {
    px: [1, 4],
    in_bar: true,
    words: ["keep control sizes constant"],
  },
  "<form id=grow-form>": {
    px: [15, Infinity],
    direction: "wider",
    words: ["made it wider by"],
  },
  "<form id=shrink-btn-form>": {
    moved: "<button id=shrink-btn-toggle>",
    px: [15, Infinity],
    direction: "narrower",
    in_bar: true,
    words: ["made it narrower by", "keep control sizes constant"],
  },
  "<form id=grow-btn-form>": {
    px: [15, Infinity],
    direction: "wider",
    words: ["made it wider by"],
  },
  "<div id=unwrapped-play-bar>": {
    px: [15, Infinity],
    direction: "narrower",
    words: ["made it narrower by"],
  },
  "<form id=nested-scroll-form>": {
    moved: "<button id=nested-scroll-toggle>",
    px: 30,
    direction: "up",
    in_bar: true,
  },
  "<fieldset> in <form id=shifting-aside>": {
    moved: "<div id=pg-row-1>",
    px: 60,
    direction: "down",
    in_bar: false,
  },
  "<form id=preset-aside>": {
    moved: "<div id=preset-stage-row>",
    px: 55,
    direction: "down",
    in_bar: false,
  },
  "<fieldset id=wrapped-fs>": {
    moved: "<div id=wrapped-out>",
    px: 80,
    direction: "right",
    words: ["hold the preview's width across states"],
  },
  "<lf-playground id=rebuild-pg>": {
    moved: "<div id=rebuild-stage>",
    px: 90,
    direction: "down",
  },
  "<lf-playground id=split-cards-pg>": { moved: "<div id=split-card-stage>", px: 45 },
  "<div id=untyped-bar>": { px: [20, Infinity], direction: "narrower", in_bar: true },
  "<div id=idless-btn-group>": { px: 90 },
  "<form id=same-name-cbs>": { px: 90 },
  "<form id=valueless-radios>": { px: 90 },
};

const PREVIEW_SHIFTS_PAGE = leafPage(
  "Preview shifts",
  `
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
    <lf-playground id="shifting-pg" controls="top">
      <form id="shifting-aside">
        <fieldset>
          <legend>Policy</legend>
          <label id="pg-short"><input type="radio" name="policy" value="short" checked> Short</label>
          <label id="pg-long"><input type="radio" name="policy" value="long"> Long</label>
        </fieldset>
      <button>Use policy</button></form>
      <div id="pg-rows">
        <div id="pg-summary" style="block-size: 30px">Summary</div>
        <div id="pg-row-1" style="block-size: 32px">Row 1</div>
      </div>
      <output name="summary">Apply <output for="policy"></output>.</output>
    </lf-playground>
  </lf-group>
  <lf-group id="preset-pg-group" label="Pick a preset">
    <lf-playground id="preset-pg" controls="top">
      <form id="preset-aside">
      <button id="preset-base" commandfor="preset-pg" command="--set" value="scale=1">Base</button>
      <button id="preset-tall" commandfor="preset-pg" command="--set" value="scale=3">Tall</button>

        <label>Scale <input type="range" name="scale" min="1" max="3" value="1"></label>
      <button>Use preset</button></form>
      <div id="preset-stage">
        <div id="preset-summary" style="block-size: 20px">Base summary</div>
        <div id="preset-stage-row" style="block-size: 32px">Compared row</div>
      </div>
      <output name="summary">Use scale <output for="scale"></output>.</output>
    </lf-playground>
  </lf-group>
  <lf-group id="steady-pg-group" label="Pick a steady mode">
    <lf-playground id="steady-pg" controls="top">
      <form id="steady-aside">
        <fieldset>
          <legend>Mode</legend>
          <label id="steady-a"><input type="radio" name="mode" value="a" checked> A</label>
          <label id="steady-b"><input type="radio" name="mode" value="b"> B</label>
        </fieldset>
      <button>Use steady</button></form>
      <div id="steady-stage">
        <div id="steady-box" style="min-block-size: 80px">Steady summary</div>
        <div id="steady-row" style="block-size: 32px">Steady row</div>
      </div>
      <output name="summary">Apply <output for="mode"></output>.</output>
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
  <lf-playground id="wrapped-pg" settled><form>
    <div id="wrapped-shell">
      <fieldset id="wrapped-fs">
        <label><input type="radio" name="wrapped-mode" value="a" checked> A</label>
        <label><input type="radio" name="wrapped-mode" value="b"> B</label>
      </fieldset>
      <div id="wrapped-out" style="block-size: 30px; inline-size: 120px">Wrapped output</div>
    </div>
  </form></lf-playground>
  <lf-playground id="rebuild-pg" settled><form>
    <div id="rebuild-bar">
      <label><input type="checkbox" name="rebuild-first" id="rebuild-first"> First</label>
      <label><input type="checkbox" name="rebuild-second" id="rebuild-second"> Second</label>
    </div>
    <div id="rebuild-spacer" style="block-size: 20px"></div>
    <div id="rebuild-stage" style="block-size: 30px">Rebuilt stage</div>
  </form></lf-playground>
  <lf-playground id="split-cards-pg" settled><form>
    <div id="split-cards">
      <article><label><input type="radio" name="split-card" value="a" checked> Card A</label></article>
      <article><label><input type="radio" name="split-card" value="b"> Card B</label></article>
    </div>
    <div id="split-spacer" style="block-size: 20px"></div>
    <div id="split-card-stage" style="block-size: 30px">Split stage</div>
  </form></lf-playground>
  <lf-playground id="collision-pg" settled><form>
    <div id="idless-btn-group" role="group">
      <button type="button" aria-pressed="true">One</button>
      <button type="button" aria-pressed="false">Two</button>
      <button type="button" aria-pressed="false">Three</button>
    </div>
    <div id="idless-btn-spacer" style="block-size: 20px"></div>
    <div id="idless-btn-stage" style="block-size: 30px">Buttons stage</div>
  </form></lf-playground>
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
        \`<label><input type="checkbox" name="rebuild-first" id="rebuild-first" \${checked ? "checked" : ""}> First</label>\` +
        \`<label><input type="checkbox" name="rebuild-second" id="rebuild-second"> Second</label>\`;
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
`,
  {
    head:
      "<style>" +
      ".stack-grid { display: grid; grid-template-columns: minmax(0, 1fr); }" +
      ".stack-grid > * { grid-area: 1 / 1; }" +
      ".hidden-panel { visibility: hidden; }" +
      ".bold-pill { padding-inline: 8px; }" +
      '.bold-pill[aria-pressed="true"] { padding-inline: 9px; }' +
      "</style>",
  },
);

test("preview controls that move under the user are advised about", async ({
  isolatedSession,
  serve,
  watchedBrowser,
}) => {
  const togglePkg = path.join(isolatedSession.dir, "toggle-package");
  addTestWidgetPackage(togglePkg, "lf-widget-toggle", {
    moduleFixture: "registered-view-toggle.js",
    declaration: { verbatim: undefined },
  });
  const served = await serve(PREVIEW_SHIFTS_PAGE, {
    packages: ["playground", togglePkg],
  });
  const { findings, complete } = await renderRevision(
    watchedBrowser.unwatched,
    served.url,
    { desktop: WINDOW },
  );
  expect(complete, JSON.stringify(findings)).toBe(true);
  const shifts = findings.filter((f) => f.code === "preview-shift");
  expect(shifts.map((f) => f.at).sort()).toEqual(Object.keys(SHIFTS).sort());

  for (const { at, severity, values, text } of shifts) {
    const { px, words = [], ...exact } = SHIFTS[at]!;
    expect.soft(severity, at).toBe("warning");
    expect.soft(values, at).toMatchObject(exact);
    if (typeof px === "number") expect.soft(values["px"], at).toBe(px);
    else if (px) {
      expect.soft(values["px"], at).toBeGreaterThanOrEqual(px[0]);
      expect.soft(values["px"], at).toBeLessThan(px[1]);
    }
    for (const said of words) expect.soft(text, at).toContain(said);
  }
  const at = (bar: string) => shifts.find((f) => f.at === bar)!;
  expect(at("<fieldset> in <form id=shifting-aside>").values).not.toHaveProperty(
    "culprit",
  );
  const bar = "<form id=bar-shift-form>";
  expect(at(bar).text.split(bar), "the bar is named once").toHaveLength(2);
});

test("a preview switch whose handler throws fails the check", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Throwing preview switch",
      `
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

`,
    ),
  );
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    findings.filter(
      (f) =>
        f.severity === "error" &&
        ["page-exception", "console-error"].includes(f.code) &&
        f.text.includes("preview switch boom"),
    ),
    JSON.stringify(findings),
  ).not.toHaveLength(0);
});

test("an unanswered entry fails the render check", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(leafPage("dropped entry", "<h1>Dropped</h1>"), {
    packages: [],
  });
  let asked = false;
  // Passes every request on but the Leaf entry's, which it accepts and never answers.
  const { findings, complete } = await holdingAnswers(
    served.url,
    (pathname) => {
      if (!pathname.endsWith("/leaf.js")) return undefined;
      asked = true;
      return new Promise(() => {});
    },
    (url) =>
      renderRevision(watchedBrowser.unwatched, url, {
        servedTimeoutMs: EXPECTED_STALL_MS,
        desktop: WINDOW,
      }),
  );
  expect(asked, "the browser never requested the held entry").toBe(true);
  expect(complete).toBe(false);
  expect(findings.map((f) => f.code)).toEqual(["not-ready"]);
});

test("a refused document reports its status", async ({ serve, watchedBrowser }) => {
  const served = await serve(leafPage("Refused", "<h1>Refused</h1>"), { packages: [] });
  const refused = new URL(served.url);
  refused.search = "?t=not-the-page-key";
  const { findings, complete } = await renderRevision(
    watchedBrowser.unwatched,
    refused.href,
    { servedTimeoutMs: EXPECTED_STALL_MS, desktop: WINDOW },
  );
  expect(complete).toBe(false);
  expect(findings).toHaveLength(1);
  expect(findings[0]!.unread).toBe(true);
  expect(findings[0]!.text).toContain("HTTP 401");
});

const resizedBoxPage = (turns: "1" | "Infinity") =>
  leafPage(
    "Resized box",
    `
<h1 id="t">Resized box</h1>
<div style="height: 100px; overflow: hidden"><div id="box" style="height: 40px"></div></div>
<script>
let turns = 0;
window.lfNotices = 0;
addEventListener("error", (event) => {
  if (event.message.startsWith("ResizeObserver loop")) window.lfNotices++;
});
const box = document.getElementById("box");
new ResizeObserver(() => {
  if (turns++ < ${turns}) box.style.height = \`\${40 + turns}px\`;
}).observe(box);
</script>
`,
  );

for (const [name, turns] of [
  ["a box that comes to rest", "1"],
  ["a box that never rests", "Infinity"],
] as const) {
  test(`${name} raises a resize notice, and the check judges it by what moves`, async ({
    serve,
    watchedBrowser,
  }) => {
    const { url } = await serve(resizedBoxPage(turns));
    const page = await watchedBrowser.unwatched.newPage();
    try {
      await page.goto(url);
      await page.waitForFunction(() => (window as { lfNotices?: number }).lfNotices);
    } finally {
      await page.close();
    }

    const { findings } = await renderRevision(watchedBrowser.unwatched, url);
    if (turns === "1") expect(findings).toEqual([]);
    else expect(findings.filter((f) => f.code === "still-drawing")).toHaveLength(1);
  });
}

test("a page slow to draw each width is read at those it has time for", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage("Slow to resize", "<h1>Slow to resize</h1><p>Words.</p>"),
  );
  const { findings, complete } = await renderRevision(
    watchedBrowser.unwatched,
    served.url,
    { sweepLimit: Duration.zero },
  );
  expect(complete).toBe(true);
  expect(findings.map((f) => [f.code, f.values["read"]])).toEqual([["slow-resize", 1]]);
});

test(
  "a picture that never comes doesn't hold the check",
  { tag: "@firefox" },
  async ({ serve, watchedBrowser }) => {
    const silent = http.createServer(() => undefined);
    await new Promise<void>((listening) =>
      silent.listen(0, "127.0.0.1", () => listening()),
    );
    try {
      const { port } = silent.address() as AddressInfo;
      const served = await serve(
        leafPage(
          "A late picture",
          `<h1 id="t">A late picture</h1><img id="late" alt="" width="200" height="100"` +
            ` src="http://127.0.0.1:${port}/late.png">`,
        ),
      );
      const reading = await renderRevision(watchedBrowser.unwatched, served.url);
      expect([reading.complete, reading.findings]).toEqual([true, []]);
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  },
);

test("a widget that throws on the replay fails the check", async ({
  isolatedSession,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(REPLAY_THROWS_PAGE, {
    packages: replayThrowsPackages(isolatedSession),
  });
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    findings
      .filter((f) => f.severity === "error")
      .map((f) => f.text)
      .join("\n"),
  ).toContain("replay rejected");
});

for (const draws of [false, true]) {
  test(`a page script's frame loop that ${draws ? "rewrites a heading is named" : "changes nothing reads clean"}`, async ({
    serve,
    watchedBrowser,
  }) => {
    const paint = draws ? "heading.textContent = `Long ${++n}`;" : "";
    const served = await serve(
      LONG_PAGE.replace(
        "</head>",
        '<script>const heading = document.getElementById("t"); let n = 0;' +
          `const paint = () => { ${paint} requestAnimationFrame(paint); };` +
          "requestAnimationFrame(paint);</script></head>",
      ),
    );
    const { findings, complete } = await renderRevision(
      watchedBrowser.unwatched,
      served.url,
      { servedTimeoutMs: 30_000, desktop: WINDOW },
    );
    expect(complete).toBe(true);
    expect(
      findings
        .filter((f) => f.code === "still-drawing")
        .map((f) => f.values["changed"]),
    ).toEqual(draws ? [["<h1 id=t>"]] : []);
  });
}

// Delivery holds an inline classic script inside `<template id="lf-source">` until the
// runtime mounts the page and listens, so plain `page check` hears what it throws.
test("what an inline classic script throws reaches the check with its throw site", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage("Early fault", '<p id="words">Words.</p>').replace(
      "</main>",
      "</main><script>function parseTimeFault() {" +
        " throw new TypeError('thrown while parsing'); }" +
        " Promise.reject(new RangeError('rejected while parsing'));" +
        " parseTimeFault();</script>",
    ),
  );
  const reports = (await runPageCode(watchedBrowser.unwatched, served.url))
    .filter((f) => f.code === "page-report")
    .map((f) => String(f.values?.["text"]));
  expect(
    reports.filter(
      (text) =>
        text.includes("TypeError: thrown while parsing") &&
        text.includes("parseTimeFault"),
    ),
    JSON.stringify(reports),
  ).not.toHaveLength(0);
  expect(reports.join("\n")).toContain("RangeError: rejected while parsing");
});

const IN_FORCE_PAGE = leafPage(
  "state in force",
  `
<h1 id="ab-t">The v1 cutover</h1>
<p id="ab-moves">Moved by the page's own script</p>
<script>
  // Moves each time the tally draws, so it always moves within the check's replay.
  let moves = 0;
  new MutationObserver((records) => {
    if (records.some(({ target }) => (target.closest ? target : target.parentElement)?.closest("#tally-fitted")))
      document.getElementById("ab-moves").style.opacity = String(1 / (2 + (++moves % 7)));
  }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
</script>
<lf-group id="ab-pick-decision" label="How should the schema migrate?"><h2 id="ab-pick-decision-h">How should the schema migrate?</h2>
<lf-options id="ab-pick">
  <lf-option id="ab-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="ab-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-board id="ab-work">
  <lf-column id="ab-doing" label="Doing"><lf-card id="ab-importer" label="Wire the importer"><strong>Wire the importer</strong></lf-card></lf-column>
  <lf-column id="ab-done" label="Done"><lf-card id="ab-notes" label="Draft the notes"><strong>Draft the notes</strong></lf-card></lf-column>
</lf-board>
<lf-draft id="ab-email"><pre>The words as this version authored them.</pre></lf-draft>
<lf-suggestion id="ab-sug-410">
  <lf-old><p id="ab-404">The retired response is a plain 404.</p></lf-old>
  <lf-new><p>The retired response is a 410 Gone.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="ab-sug-logs">
  <lf-old><p id="ab-roll">Access logs roll off after 30 days.</p></lf-old>
  <lf-new><p>Access logs are kept for 90 days.</p></lf-new>
</lf-suggestion>
<lf-group id="ab-triage-decision" label="Which edge cases survive?"><h2 id="ab-triage-decision-h">Which edge cases survive?</h2>
<lf-options id="ab-triage" multiple>
  <lf-option id="ab-expiry" label="Buffer expiry writes"><strong>Buffer expiry writes</strong></lf-option>
  <lf-option id="ab-capacity" label="Partition capacity"><strong>Partition capacity</strong></lf-option>
</lf-options></lf-group>
<lf-group id="ab-card-decision" label="How should the cutover note look?"><h2 id="ab-card-decision-h">How should the cutover note look?</h2>
<lf-playground id="ab-card" controls="top">
  <form>
    <label id="radius">Corner radius, px <input type="range" name="radius" min="0" max="24" value="12"></label>
    <fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  <button>Use these settings</button></form>
  <div id="ab-card-preview">
    <article id="ab-card-note"><strong>The cutover lands on Friday</strong><p>Read the migration notes before the freeze.</p></article>
  </div>
  <output name="summary" id="ab-card-instruction">Use a
    <output for="radius"></output>px corner radius and a
    <output for="tone"></output> tone.
  </output>
</lf-playground></lf-group>
<lf-group id="ab-callers-decision"><h2>Which callers can be deleted?</h2>
<lf-table id="ab-callers" answers="Delete, Keep"><table>
  <thead><tr><th>Caller</th><th>Last used</th></tr></thead>
  <tbody><tr id="ab-feeder" data-recommended="Delete"><td>feeder-sync</td><td>May</td></tr></tbody>
</table></lf-table></lf-group>
<lf-fleet id="ab-fleet"></lf-fleet>
<lf-inbox id="ab-inbox"></lf-inbox>
<lf-open-items id="ab-open">
  <lf-open-item id="ab-call" kind="call" label="Kept the old importer">Reverse to drop it.</lf-open-item>
</lf-open-items>
<lf-tally id="tally-fitted" count="2">
  <pre>Baffles fitted. Counted on the last walk round.</pre>
</lf-tally>
<lf-tally id="tally-seen" count="0">
  <pre>Nothing at the feeders this week.</pre>
</lf-tally>
`,
);

const ACTIONS_IN_FORCE: readonly [string, string, Record<string, unknown>][] = [
  ["ab-pick", "choose", { value: ["ab-stage"], words: ["Rewrite the callers first"] }],
  ["ab-work", "move", { unit: "ab-importer", value: "ab-done", rank: "0i" }],
  ["ab-work", "move", { unit: "ab-notes", value: "ab-done", rank: "09" }],
  ["ab-email", "edit", { value: "The words as the user rewrote them." }],
  ["ab-sug-410", "decide", { outcome: "accept" }],
  ["ab-sug-logs", "decide", { outcome: "reject" }],
  ["ab-triage", "mark", { value: ["ab-capacity"] }],
  ["ab-triage", "choose", { value: ["ab-capacity"] }],
  ["ab-card", "tune", { values: { radius: 20, tone: "bold" } }],
  [
    "ab-card",
    "keep",
    { settings: "radius=20&tone=bold", scripted: [], name: "Bold · radius 20" },
  ],
  [
    "ab-card",
    "choose",
    {
      values: { radius: 20, tone: "bold" },
      changed: ["radius", "tone"],
      says: { summary: "Use a 20px corner radius and a bold tone." },
    },
  ],
  ["ab-callers", "mark", { row: "ab-feeder", answer: "Keep" }],
  [
    "ab-callers",
    "done",
    { answered: { "ab-feeder": "Keep" }, changed: ["ab-feeder"], left: {} },
  ],
  ["ab-fleet", "park", { entry: "elsewhere", as: "parked at its last revision" }],
  ["ab-inbox", "park", { decision: "elsewhere", as: "Which baffle first?" }],
  [
    "ab-fleet",
    "launch",
    {
      request: "ab-launch",
      asked: "2026-06-01T09:00:00Z",
      prompt: "Fit the baffles",
    },
  ],
  [
    "ab-fleet",
    "end",
    {
      request: "ab-end",
      asked: "2026-06-01T09:05:00Z",
      page_key: "aviary-baffles",
      title: "Fit the baffles",
    },
  ],
  [
    "ab-fleet",
    "close",
    {
      request: "ab-close",
      asked: "2026-06-01T09:07:00Z",
      page_key: "aviary-poles",
      title: "Mount the poles",
    },
  ],
  [
    "ab-fleet",
    "ask",
    {
      request: "ab-ask",
      asked: "2026-06-01T09:10:00Z",
      harness: "codex",
      session: "ab-session",
      name: "Fit the baffles",
    },
  ],
  ["ab-open", "dismiss", { value: ["ab-call"] }],
  ["ab-open", "clear", { finished: ["ab-importer@ended"] }],
  ["ab-open", "act", { item: "ab-call", action: "reverse" }],
  ["tally-fitted", "step", { value: "3" }],
  ["tally-fitted", "caption", { value: "Two grays at the north feeder." }],
];

test("the render check applies every action in force a second time", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(IN_FORCE_PAGE, {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-tally": {
          description: "A tally whose renderer mutates relative to current DOM.",
          attributes: {
            properties: {
              count: { type: "string", pattern: "^[0-9]+$" },
              invalidated: { type: "boolean" },
            },
            required: ["id", "count"],
          },
          content: "data",
          verbatim: true,
          verbs: {
            step: { unit: "widget", record: { kind: "value", attr: "count" } },
            caption: { unit: "widget", record: { kind: "body" } },
          },
        },
      }),
      "page/widgets/lf-tally.js": widgetFixture("relative"),
    },
  });

  for (const [widget, verb, detail] of ACTIONS_IN_FORCE) {
    await served.postEvent({
      kind: "action",
      author: "user",
      revision: 1,
      widget,
      verb,
      detail,
    });
  }

  await openPage(page, served.url);
  const inForceIds = [...new Set(ACTIONS_IN_FORCE.map(([widget]) => widget))].sort();
  const inForce: {
    readonly widget: string;
    readonly tag: string;
    readonly key: string;
    readonly verb: string;
  }[] = [];
  for (const widget of inForceIds) {
    const locator = page.locator(`#${widget}`);
    const tag = await locator.evaluate((el) => el.localName);
    const verbs = await widgetVerbsInPage.call("verbs", locator);
    for (const [key, held] of Object.entries(verbs)) {
      const actions =
        held.units !== null && held.units !== undefined
          ? Object.values(held.units)
          : [held.action];
      for (const action of actions) {
        if (action) inForce.push({ widget, tag, key, verb: action });
      }
    }
  }
  const regResponse = await page.request.get(
    `${new URL(page.url()).origin}/registry.json`,
  );
  const registry = (await regResponse.json()) as Record<
    string,
    { readonly verbs?: Record<string, unknown> }
  >;
  await regResponse.dispose();
  await page.close();

  const declared = new Set<string>();
  for (const [tag, entry] of Object.entries(registry)) {
    if (!tag.startsWith("lf-")) continue;
    for (const verb of Object.keys(entry.verbs ?? {})) {
      declared.add(`${tag}:${verb}`);
    }
  }
  expect(
    new Set(inForce.map((row) => `${row.tag}:${row.verb}`)),
    "each declared verb needs an event in ACTIONS_IN_FORCE",
  ).toEqual(declared);

  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    findings
      .filter((f) => f.severity === "error")
      .map((f) => [f.code, f.at, f.values["changed"]]),
  ).toEqual([
    ["relative-render", "<lf-tally id=tally-fitted>", ["tally-fitted", "body text"]],
    ["relative-render", "<lf-tally id=tally-seen>", ["body text"]],
  ]);
});

test("the render check reports a server that stops answering", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(REPLY_HOST_PAGE);
  let asked = false;
  // The page reads its registry under its revision; this is the gate's own read.
  const { findings } = await holdingAnswers(
    served.url,
    (pathname) => {
      if (pathname !== "/registry.json") return undefined;
      asked = true;
      return new Promise(() => {});
    },
    (url) =>
      renderRevision(watchedBrowser.unwatched, url, {
        servedTimeoutMs: EXPECTED_STALL_MS,
      }),
  );
  expect(asked, "nothing asked for /registry.json, so nothing stalled").toBe(true);
  expect(findings.map((f) => f.code)).toEqual(["browser-error"]);
});

test("the render check reads a page that has finished arriving", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serveDrift(serve, "");
  // Unsettled, the note stands over the paragraph below it.
  await openPage(page, served.url);
  await rendered(page);
  const covered = await evaluateProbe<{ at: string }[]>(page, "coveredWords");
  expect(covered.map((f) => f.at)).toEqual(["<strong> in <lf-drift id=drift-note>"]);

  // The action lands after the server has drawn the document, so only a later read
  // brings it to the page.
  let settled: ReturnType<typeof served.postEvent> | undefined;
  const { findings } = await holdingAnswers(
    served.url,
    (pathname) =>
      pathname.endsWith("/versions/v1.html")
        ? (settled ??= served.postEvent({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "drift-note",
            verb: "settle",
            detail: { value: "0" },
          }))
        : undefined,
    (url) => renderRevision(watchedBrowser.unwatched, url),
  );
  expect(settled).toBeDefined();
  expect(findings).toEqual([]);
});

test("the render check flags unreadable SVG labels in either scheme and passes readable ones", async ({
  serve,
  watchedBrowser,
}) => {
  const source = leafPage(
    "SVG contrast",
    `<h1>SVG contrast</h1>
<figure id="fig-solid">
  <svg id="svg-solid" class="lf-drawing" viewBox="0 0 320 72" role="img" aria-label="Bare danger box">
    <rect class="danger" x="10" y="10" width="300" height="52" rx="6" />
    <text class="small" x="160" y="40" text-anchor="middle"><tspan>Muted on solid danger</tspan></text>
  </svg>
</figure>
<figure id="fig-dark-only">
  <svg id="svg-dark-only" class="lf-drawing" viewBox="0 0 320 72" role="img" aria-label="Hardcoded pale box">
    <rect class="pale-box" x="10" y="10" width="300" height="52" rx="6" />
    <text class="strong" x="160" y="40" text-anchor="middle">Breaks only in dark</text>
  </svg>
</figure>
<figure id="fig-undef">
  <svg id="svg-undef" class="lf-drawing" viewBox="0 0 320 72" role="img" aria-label="Undefined token text">
    <rect class="box" x="10" y="10" width="300" height="52" rx="6" />
    <text class="undef-ink" x="160" y="40" text-anchor="middle">Undefined token</text>
  </svg>
</figure>
<figure id="fig-opacity">
  <svg id="svg-opacity" class="lf-drawing" viewBox="0 0 320 72" role="img" aria-label="Faded group">
    <g opacity="0.25">
      <rect class="box" x="10" y="10" width="300" height="52" rx="6" />
      <text class="strong" x="160" y="40" text-anchor="middle">Group opacity 0.25</text>
    </g>
  </svg>
</figure>
<figure id="fig-clean">
  <svg id="svg-clean" class="lf-drawing" viewBox="0 0 420 120" role="img" aria-label="Readable boxes and skips">
    <defs>
      <linearGradient id="g-skip" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#222" />
        <stop offset="100%" stop-color="#eee" />
      </linearGradient>
    </defs>
    <rect class="box danger" x="10" y="10" width="120" height="44" rx="6" />
    <text class="small" x="70" y="36" text-anchor="middle">Tinted danger</text>
    <rect class="box warn" x="140" y="10" width="120" height="44" rx="6" />
    <text class="small warn" x="200" y="36" text-anchor="middle">Tinted warn</text>
    <rect class="box" x="270" y="10" width="140" height="44" rx="6" />
    <rect class="highlight" x="270" y="10" width="140" height="44" rx="6" />
    <text class="small" x="340" y="36" text-anchor="middle">Highlight above floor</text>
    <rect x="10" y="66" width="120" height="44" fill="url(#g-skip)" />
    <text class="strong" x="70" y="92" text-anchor="middle">Over gradient</text>
    <rect x="140" y="66" width="120" height="44" fill="#1c1b18" />
    <text x="200" y="92" text-anchor="middle" style="fill: #1c1b18; stroke: #ffffff; stroke-width: 4; paint-order: stroke">Haloed</text>
    <rect x="270" y="66" width="140" height="44" fill="#1c1b18" />
    <text x="340" y="84" text-anchor="middle" style="fill: #1c1b18" opacity="0">Invisible</text>
    <text x="340" y="102" text-anchor="middle" style="fill: transparent">Transparent fill</text>
  </svg>
</figure>
<figure id="fig-overlay" style="position: relative; height: 48px">
  <div style="position: absolute; inset: 0; background: #1c1b18"></div>
  <svg id="svg-overlay" style="position: absolute; inset: 0; width: 100%; height: 100%" viewBox="0 0 320 48" role="img" aria-label="Overlay over sibling backdrop">
    <text x="160" y="30" text-anchor="middle" style="fill: #ffffff">Over dark sibling</text>
  </svg>
</figure>`,
    {
      head: `<style>
        svg.lf-drawing .pale-box { fill: #fef3c7; }
        svg.lf-drawing text.undef-ink { fill: var(--lf-does-not-exist); }
      </style>`,
    },
  );
  const served = await serve(source);
  const { findings, complete } = await renderRevision(
    watchedBrowser.unwatched,
    served.url,
  );
  expect(complete).toBe(true);
  expect(findings.filter((f) => f.severity === "error")).toEqual([]);

  const low = findings.filter((f) => f.code === "low-contrast");
  expect(
    low.map((f) => ({
      at: f.at,
      scheme: f.values["scheme"],
      bgSource: f.values["bg_source"],
      words: f.values["words"],
    })),
  ).toEqual([
    {
      at: "<svg id=svg-solid>",
      scheme: "light",
      bgSource: "<rect.danger>",
      words: "Muted on solid danger",
    },
    {
      at: "<svg id=svg-opacity>",
      scheme: "light",
      bgSource: "<rect.box>",
      words: "Group opacity 0.25",
    },
    {
      at: "<svg id=svg-solid>",
      scheme: "dark",
      bgSource: "<rect.danger>",
      words: "Muted on solid danger",
    },
    {
      at: "<svg id=svg-dark-only>",
      scheme: "dark",
      bgSource: "<rect.pale-box>",
      words: "Breaks only in dark",
    },
    {
      at: "<svg id=svg-undef>",
      scheme: "dark",
      bgSource: "<rect.box>",
      words: "Undefined token",
    },
    {
      at: "<svg id=svg-opacity>",
      scheme: "dark",
      bgSource: "<rect.box>",
      words: "Group opacity 0.25",
    },
  ]);
  expect(low[3]!.text).toMatch(
    /^<svg id=svg-dark-only> draws a label below 3:1 contrast in the dark scheme, lowest \('Breaks only in dark'\) at 1\.\d+:1 \(#[0-9a-f]{6} on #fef3c7 <rect\.pale-box>\)$/,
  );
});
