/* Parity between server-side rendering (`server/serving/ssr.ts` / `composeDocument`)
   and client source construction (`buildPageSource` via the shared `source-walk.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { buildPageSource } from "/runtime/records/leaf-root.js";
import { mergeSourceAttrs } from "/runtime/readings/source-walk.js";
import { blockAttributes } from "/runtime/readings/block-anchors.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { composeDocument, deliveryAddress } from "../../server/serving/delivery.ts";
import {
  elementAttrs,
  isHtmlElement,
  parseSourceDocument,
} from "../../server/source/html.ts";

const REGISTRY = {
  $modules: {
    "lf-deck": "widgets/lf-deck.js",
    "lf-tabs": "widgets/lf-tabs.js",
    "lf-slides": "widgets/lf-slides.js",
    "lf-steps": "widgets/lf-steps.js",
    "lf-chained": "widgets/lf-chained.js",
    "lf-draft": "widgets/lf-draft.js",
  },
  "lf-deck": {
    content: "members",
    views: { members: ":not(script, style, template)" },
  },
  "lf-tabs": {
    content: "members",
    views: { members: "lf-tab" },
  },
  "lf-slides": {
    content: "members",
    views: { members: "section.slide" },
  },
  "lf-steps": {
    content: "members",
    views: { members: "[data-step]" },
  },
  "lf-chained": {
    content: "members",
    views: { members: "[id^='step-'] + [id^='step-']" },
  },
  "lf-pane": {
    "reading-role": "pane",
  },
  "lf-group": {
    "reading-role": "group",
  },
  "lf-draft": {
    content: "markdown",
  },
};

const FIXTURE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>SSR Parity</title></head>
<body>
<main class="layout-column">
  <h1 id="h-top">Top</h1>
  <lf-deck id="deck">
    <section id="deck-1">Slide 1</section>
    <section id="deck-2">Slide 2</section>
    <style>.ignored {}</style>
  </lf-deck>
  <lf-tabs id="tabs">
    <lf-tab id="tab-1"><iframe id="frame-in-tab" src="https://example.com/frame"></iframe></lf-tab>
    <lf-tab id="tab-2">Tab 2</lf-tab>
  </lf-tabs>
  <lf-slides id="slides">
    <p id="slide-intro">Intro</p>
    <section id="slide-1" class="slide">One</section>
    <section id="slide-2" class="slide">Two</section>
  </lf-slides>
  <lf-steps id="steps">
    <div id="step-a" data-step="1">A</div>
    <div id="step-aside">Aside</div>
    <div id="step-b" data-step="2">B</div>
  </lf-steps>
  <lf-chained id="chained">
    <p id="step-1">1</p>
    <p id="step-2">2</p>
    <p id="step-other">3</p>
  </lf-chained>
  <pre id="pre-plain">plain pre</pre>
  <pre id="pre-code"><code>const x = 1;</code></pre>
  <p><code id="math-inline" class="language-math">x^2 + y^2</code></p>
  <pre id="pre-math"><code class="language-math">\\frac{1}{2}</code></pre>
  <div id="shadow-host"><template shadowrootmode="open"><p>Shadow</p></template><p id="shadow-light">Light</p></div>
  <my-chart id="chart" inert aria-busy="true"><p>Fallback</p></my-chart>
  <p><a id="ext-text" href="https://example.com/docs">Docs</a></p>
  <p><a id="ext-svg" href="https://example.com/icon"><svg></svg></a></p>
  <lf-pane id="pane"><header id="pane-head">H</header><section id="pane-body">B</section><footer id="pane-foot">F</footer></lf-pane>
  <lf-group id="grp" label="Choice"><p id="grp-p">Pick</p></lf-group>
  <lf-draft id="draft"><pre>**Hello** [ext](https://example.com)</pre></lf-draft>
  <h2 id="h-after">After</h2>
  <!-- Place <noscript> after #h-after: happy-dom parses <noscript> with scripting disabled
       (creating a <p> element child that advances keySeq by 1), whereas real browsers and
       parse5 keep <noscript> content as text when scripting is enabled. -->
  <noscript><p>No JS</p></noscript>
  <script>window.shouldWait = true;</script>
</main>
</body>
</html>`;

const flattenClient = (nodes, out = new Map()) => {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    const attrs = blockAttributes(node, mergeSourceAttrs(node));
    if (attrs.id) out.set(attrs.id, { node, attrs });
    flattenClient(node.children, out);
  }
  return out;
};

const flattenSsr = (nodes, out = new Map()) => {
  for (const node of nodes) {
    if (!isHtmlElement(node)) continue;
    const attrs = elementAttrs(node);
    if (attrs.id) out.set(attrs.id, { node, attrs });
    if (node.tagName === "template") continue;
    flattenSsr(node.childNodes, out);
  }
  return out;
};

test("SSR body matches buildPageSource across view selectors, keys, marks, shadows, opaque tags, and Markdown", () => {
  adoptRegistry(REGISTRY);
  const composed = composeDocument({
    document: parseSourceDocument(FIXTURE),
    revision: 1,
    version: null,
    reloadDigest: "sha256:parity",
    resources: new Map(),
    registry: REGISTRY,
    delivery: {
      address: deliveryAddress("/p", "/p/r1"),
      runtime: "<script></script>",
    },
  });

  // Unmodified source template stays alongside SSR HTML.
  const sourceAt = composed.indexOf('<template id="lf-source">');
  assert.ok(sourceAt > -1);
  const ssrHtml = composed.slice(0, sourceAt);
  assert.ok(composed.includes("data-lf-eui-state"));

  // Parse composed HTML and split SSR body from `#lf-source`.
  const parsed = parseSourceDocument(composed);
  const body = parsed.tree.childNodes
    .flatMap((n) => (isHtmlElement(n) ? n.childNodes : []))
    .find((n) => isHtmlElement(n) && n.tagName === "body");
  assert.ok(body && isHtmlElement(body));
  const sourceTpl = body.childNodes.find(
    (n) =>
      isHtmlElement(n) &&
      n.tagName === "template" &&
      elementAttrs(n).id === "lf-source",
  );
  assert.ok(sourceTpl && isHtmlElement(sourceTpl));

  // Verify `#lf-source` preserves author attributes and frame `src` verbatim.
  const sourceById = flattenSsr(sourceTpl.content.childNodes);
  assert.equal(sourceById.get("chart")?.attrs.inert, "");
  assert.equal(sourceById.get("chart")?.attrs["aria-busy"], "true");
  assert.equal(
    sourceById.get("frame-in-tab")?.attrs.src,
    "https://example.com/frame",
  );

  // Build client Source from `#lf-source` markup (matching `captureInitialDocument`).
  const sourceStart = sourceTpl.sourceCodeLocation.startTag.endOffset;
  const sourceEnd = sourceTpl.sourceCodeLocation.endTag.startOffset;
  const tpl = document.createElement("template");
  tpl.innerHTML = composed.slice(sourceStart, sourceEnd);
  const clientNodes = buildPageSource(tpl.content);
  const clientById = flattenClient(clientNodes);

  // Collect SSR elements excluding `#lf-source`.
  const ssrChildren = body.childNodes.filter((n) => n !== sourceTpl);
  const ssrById = flattenSsr(ssrChildren);

  // Same key sequence and block anchors across every heading/code block, including after
  // declarative shadow roots, opaque custom elements, formulas, and Markdown bodies.
  for (const id of ["h-top", "pre-code", "h-after"]) {
    assert.ok(clientById.get(id)?.attrs["data-lf-block"], `${id} client block`);
    assert.equal(
      ssrById.get(id)?.attrs["data-lf-block"],
      clientById.get(id)?.attrs["data-lf-block"],
      `${id} block anchor mismatch`,
    );
  }
  assert.equal(ssrById.get("pre-code")?.attrs.tabindex, "0");
  assert.equal(ssrById.get("pre-code")?.attrs["aria-keyshortcuts"], "Enter");

  // View membership matches for built-in and custom CSS selectors.
  const viewCheck = [
    ["deck-1", true, false],
    ["deck-2", true, true],
    ["tab-1", true, false],
    ["tab-2", true, true],
    ["slide-intro", false, false],
    ["slide-1", true, false],
    ["slide-2", true, true],
    ["step-a", true, false],
    ["step-aside", false, false],
    ["step-b", true, true],
    ["step-1", false, false],
    ["step-2", true, false],
    ["step-other", true, true],
  ];
  for (const [id, isMember, isHidden] of viewCheck) {
    assert.equal(
      Boolean(clientById.get(id)?.node.view),
      isMember,
      `${id} client view flag`,
    );
    assert.equal(
      "data-lf-view" in (ssrById.get(id)?.attrs ?? {}),
      isMember,
      `${id} SSR data-lf-view`,
    );
    assert.equal(
      "hidden" in (ssrById.get(id)?.attrs ?? {}),
      isHidden,
      `${id} SSR hidden`,
    );
  }

  // Loading widget hosts emit `inert` + `aria-busy="true"` and drop frame `src`.
  for (const id of ["deck", "tabs", "slides", "steps", "chained", "draft"]) {
    assert.equal(ssrById.get(id)?.attrs.inert, "", `${id} inert`);
    assert.equal(ssrById.get(id)?.attrs["aria-busy"], "true", `${id} aria-busy`);
  }
  assert.equal("src" in (ssrById.get("frame-in-tab")?.attrs ?? {}), false);

  // External link text vs drawing-only, pane body/scroll marks, opaque element, shadow, noscript.
  assert.equal(ssrById.get("ext-text")?.attrs.target, "_blank");
  assert.equal(ssrById.get("ext-text")?.attrs["data-lf-external"], "");
  assert.equal(ssrById.get("ext-svg")?.attrs.target, "_blank");
  assert.equal("data-lf-external" in (ssrById.get("ext-svg")?.attrs ?? {}), false);
  assert.equal(ssrById.get("pane")?.attrs["data-lf-scroll-host"], "body");
  assert.equal(ssrById.get("pane-body")?.attrs["data-lf-scroll"], "body");
  assert.equal(clientById.get("pane-body")?.attrs["data-lf-scroll"], "body");
  assert.equal(ssrById.get("chart")?.attrs.inert, "");
  assert.equal(ssrById.get("chart")?.attrs["aria-busy"], "true");
  assert.ok(ssrHtml.includes("<noscript><p>No JS</p></noscript>"));
  assert.ok(
    ssrHtml.includes('<template shadowrootmode="open"><p>Shadow</p></template>'),
  );

  // Markdown body matches client structure and attributes.
  const ssrDraft = ssrById.get("draft")?.node;
  const ssrMd = ssrDraft?.childNodes.find(
    (n) => isHtmlElement(n) && elementAttrs(n).class === "lf-markdown-body",
  );
  const clientMd = clientById
    .get("draft")
    ?.node.children.find(
      (n) => typeof n !== "string" && n.attrs.class === "lf-markdown-body",
    );
  assert.ok(ssrMd && isHtmlElement(ssrMd));
  assert.ok(clientMd && typeof clientMd !== "string");
  assert.equal(
    elementAttrs(ssrMd)["data-lf-source-words"],
    clientMd.attrs["data-lf-source-words"],
  );

  // Hydration state ships `true` for every `leaf/WidgetHost` so client hydration
  // adopts the plain inert element in place before flipping to its real chain.
  const stateMatch =
    /<script type="application\/json" data-lf-eui-state data-lf-runtime>([\s\S]*?)<\/script>/.exec(
      composed,
    );
  assert.ok(stateMatch);
  const euiState = JSON.parse(stateMatch[1]);
  const widgetHostEntries = Object.entries(euiState).filter(([k]) =>
    /leaf\/WidgetHost\[[^\]]*\]$/.test(k),
  );
  assert.ok(widgetHostEntries.length > 0);
  for (const [k, value] of widgetHostEntries) {
    assert.equal(value, true, `${k} must ship true for hydration adoption`);
  }
});
