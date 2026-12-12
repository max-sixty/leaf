/* Single-tree `AuthoredTree`, `Seat`, `walkSource`, `reviseSource`,
   and scoped `Kept`/`Output` invariants (Phase 2 regression coverage). */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Exit, Html, Schema, Scope, UiSchema } from "/vendor/effect-ui.js";
import {
  drawAuthored,
  drawSource,
  HoldPresentation,
  Kept,
  widgetProps,
} from "/runtime/effect-widget.js";
import { defineTestWidget, registerTestWidgetSource } from "./test-widgets.mjs";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import {
  applicationPresented,
  applicationRegionsPresented,
  applicationState,
  readApplicationPresentation,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
} from "/runtime/state/semantic-state.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { renderingState } from "/runtime/base/rendering.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { reviseSource } from "/runtime/records/source-revision.js";
import { indexSourceById, PAGE_OUTPUT_SCOPE } from "/runtime/state/page-source.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { readKeptMembers } from "/runtime/state/tab-store.js";
import {
  outputProducer,
  readWidgetOutput,
  setSourceIndex,
  dropSourceIndex,
} from "/runtime/state/widget-output.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { addressableLabelWith } from "/runtime/readings/addressable-names.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

const parseNodes = (html, options = {}) => {
  const doc = document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return walkSource(doc.body, options);
};

test("nested Seats construct each widget host once (linear in nesting depth)", async () => {
  let inits = 0;
  const Nest = Html.component({
    name: "TreeNest",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => {
      inits++;
      return null;
    },
    update: {},
    view: (h) =>
      h.div.class("nest-inner").children(drawSource(h, h.props.children ?? [])),
  });
  adoptRegistry({
    "lf-nest": {},
    $modules: { "lf-nest": "widgets/lf-nest.js" },
  });
  defineTestWidget("lf-nest", Nest);

  const counts = [];
  for (let depth = 1; depth <= 6; depth++) {
    inits = 0;
    const html =
      Array.from({ length: depth }, (_, i) => `<lf-nest id="n${i}">`).join("") +
      "leaf" +
      "</lf-nest>".repeat(depth);
    const body = document.createElement("div");
    document.body.append(body);
    const tree = mountTree(body, parseNodes(html));
    await settled();
    counts.push(inits);
    tree.close();
    body.remove();
  }
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6]);
});

test("a widget holding bare words is named by them as drawn and in its Source", async () => {
  const Said = Html.component({
    name: "TreeSaid",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div
        .attr("data-lf-authored", "")
        .children(drawSource(h, h.props.children ?? [])),
  });
  adoptRegistry({ "lf-said": {}, $modules: { "lf-said": "widgets/lf-said.js" } });
  defineTestWidget("lf-said", Said);

  const body = document.createElement("div");
  document.body.append(body);
  const [section] = parseNodes(
    '<section><h2>Rollout</h2><lf-said id="said">Ship it <em>now</em></lf-said></section>',
  );
  const tree = mountTree(body, [section]);
  await settled();
  const said = section.children[1];
  assert.equal(addressableLabelWith(readAtom, said), "Ship it now");
  assert.equal(
    addressableLabelWith(readAtom, body.querySelector("#said")),
    "Ship it now",
  );
  tree.close();
  body.remove();
});

test("Seat renders authored children beside Leaf's error box when a component throws", async () => {
  const Boom = Html.component({
    name: "TreeBoom",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => {
      throw new Error("widget exploded");
    },
    update: {},
    view: (h) => h.div,
  });
  adoptRegistry({
    "lf-boom": {},
    $modules: { "lf-boom": "widgets/lf-boom.js" },
  });
  defineTestWidget("lf-boom", Boom);

  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    parseNodes(
      '<lf-boom id="b"><p class="author-explanation">Fallback copy</p></lf-boom>',
    ),
  );
  try {
    await settled();
    assert.equal(
      body.querySelector(".author-explanation")?.textContent,
      "Fallback copy",
    );
    assert.match(body.querySelector(".lf-error")?.textContent ?? "", /widget exploded/);
  } finally {
    tree.close();
    body.remove();
  }
});

test("drawAuthored marks authored content and distinguishes it from widget-drawn blocks", async () => {
  const { authorWrote } = await import("/runtime/base/ui-marks.js");
  const Listing = Html.component({
    name: "TreeListing",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.children(
        h.pre.class("drawn").children(h.code.children("drawn")),
        drawAuthored(h, h.props.children ?? []),
      ),
  });
  adoptRegistry({
    "lf-listing": {},
    $modules: { "lf-listing": "widgets/lf-listing.js" },
  });
  defineTestWidget("lf-listing", Listing);

  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    parseNodes(
      '<pre id="page"><code>page</code></pre><lf-listing id="l"><pre id="placed"><code>placed</code></pre></lf-listing>',
    ),
  );
  try {
    await settled();
    assert.equal(authorWrote(body.querySelector("#page")), true);
    assert.equal(authorWrote(body.querySelector("#placed")), true);
    assert.equal(authorWrote(body.querySelector("pre.drawn")), false);
  } finally {
    tree.close();
    body.remove();
  }
});

test("walker preserves declared widgets inside <pre> and keeps MathML annotation-xml structured", () => {
  const declarations = {
    "lf-options": {},
    "lf-option": {},
  };
  const preNodes = parseNodes(
    '<pre><lf-options id="q"><lf-option id="a">Yes</lf-option></lf-options></pre>',
    { declarations },
  );
  const pre = preNodes[0];
  assert.equal(typeof pre, "object");
  assert.equal(pre.markup, undefined);
  assert.equal(indexSourceById(preNodes).has("q"), true);

  const mathDoc = document.implementation.createHTMLDocument("");
  const math = mathDoc.createElementNS("http://www.w3.org/1998/Math/MathML", "math");
  const sem = mathDoc.createElementNS(
    "http://www.w3.org/1998/Math/MathML",
    "semantics",
  );
  const ann = mathDoc.createElementNS(
    "http://www.w3.org/1998/Math/MathML",
    "annotation-xml",
  );
  const span = mathDoc.createElement("span");
  span.id = "inside-math";
  span.textContent = "hi";
  ann.append(span);
  sem.append(ann);
  math.append(sem);
  mathDoc.body.append(math);
  const mathNodes = walkSource(mathDoc.body, { declarations });
  assert.equal(indexSourceById(mathNodes).has("inside-math"), true);
});

test("an external link takes its mark where it shows words outside its drawings, in Source as in the DOM", async () => {
  const { markExternalLink } = await import("/runtime/base/links.js");
  const external = (id, inside) =>
    `<a id="${id}" href="https://example.com/">${inside}</a>`;
  const markup = [
    external("text", "Docs"),
    external("icon-text", `<svg><circle r="4"></circle></svg> Docs`),
    external("nested-text", `<span><img alt="" src="logo.png"> Docs</span>`),
    external("formula", `<code class="language-math">x^2</code>`),
    external("empty", ""),
    external("spaces", "   "),
    external("img", ` <img alt="Logo" src="logo.png"> `),
    external("nested-img", `<span><img alt="Logo" src="logo.png"></span>`),
    external("picture", `<picture><img alt="Hero" src="hero.png"></picture>`),
    external("titled-svg", `<svg><title>GitHub</title><circle r="4"></circle></svg>`),
    external("canvas", "<canvas>A chart of requests</canvas>"),
    `<a id="same" href="https://leaf.test/guide">Local</a>`,
  ].join("");
  const shown = new Set(["text", "icon-text", "nested-text", "formula"]);
  const source = indexSourceById(parseNodes(markup));
  const dom = document.createElement("div");
  dom.innerHTML = markup;
  for (const link of dom.querySelectorAll("a")) {
    markExternalLink(link);
    const marked = shown.has(link.id);
    assert.equal(
      link.hasAttribute("data-lf-external"),
      marked,
      `${link.id} in the DOM`,
    );
    assert.equal(
      source.get(link.id)?.marks?.["data-lf-external"] === "",
      marked,
      `${link.id} in Source`,
    );
  }
});

test("walkSource lets SVG href win over xlink:href regardless of attribute order", () => {
  const nodes = parseNodes(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">` +
      `<use id="href-first" href="#modern" xlink:href="#legacy"></use>` +
      `<use id="xlink-first" xlink:href="#legacy" href="#modern"></use>` +
      `<use id="xlink-only" xlink:href="#legacy"></use>` +
      `</svg>`,
  );
  const byId = indexSourceById(nodes);
  assert.equal(byId.get("href-first")?.attrs.href, "#modern");
  assert.equal(byId.get("xlink-first")?.attrs.href, "#modern");
  assert.equal(byId.get("xlink-only")?.attrs.href, "#legacy");
});

test("reviseSource tracks inExhibit, shadow changes, literal percent values, multi-revision URLs, and interval-anchored unnamed inputs, uncrossed duplicate pairing, and matching by identity alone", () => {
  const declarations = {
    "lf-sample": { exhibit: true },
    "lf-options": {},
  };
  // 1. Inherited `inExhibit` change must not reuse the old child.
  const exBefore = parseNodes(
    '<lf-sample id="s" interactive><lf-options id="q"></lf-options></lf-sample>',
    { declarations },
  );
  const exAfter = parseNodes(
    '<lf-sample id="s"><lf-options id="q"></lf-options></lf-sample>',
    { declarations },
  );
  const exRev = reviseSource(exBefore, exAfter, { held: "/r1", arriving: "/r2" });
  assert.equal(exRev[0].children[0].inExhibit, true);

  // 2. Removing a declarative shadow root allocates a fresh key so the old shadow host is replaced.
  const shBefore = parseNodes(
    '<section id="box"><template shadowrootmode="open"><p>S</p></template><p>Light</p></section>',
  );
  const shAfter = parseNodes('<section id="box"><p>Light</p></section>');
  const shRev = reviseSource(shBefore, shAfter, { held: "/r1", arriving: "/r2" });
  assert.notEqual(shRev[0].key, shBefore[0].key);

  // 3. Literal percent-encoded attribute values (`a%20b` -> `a b`) are NOT collapsed as URLs.
  const pctBefore = parseNodes('<input id="f" value="a%20b">');
  const pctAfter = parseNodes('<input id="f" value="a b">');
  const pctRev = reviseSource(pctBefore, pctAfter, { held: "/r1", arriving: "/r2" });
  assert.equal(pctRev[0].attrs.value, "a b");

  // 4. Delivery-addressed URL stays pinned across r1 -> r2 -> r3 without flip-flopping.
  const img1 = parseNodes('<iframe id="fr" src="/r1/page/frame.html"></iframe>');
  const img2 = parseNodes('<iframe id="fr" src="/r2/page/frame.html"></iframe>');
  const img3 = parseNodes('<iframe id="fr" src="/r3/page/frame.html"></iframe>');
  const rev2 = reviseSource(img1, img2, {
    held: "/r1",
    arriving: "/r2",
    priorRoots: ["/r1"],
  });
  assert.equal(rev2[0].attrs.src, "/r1/page/frame.html");
  const rev3 = reviseSource(rev2, img3, {
    held: "/r2",
    arriving: "/r3",
    priorRoots: ["/r1", "/r2"],
  });
  assert.equal(rev3[0].attrs.src, "/r1/page/frame.html");

  // 5. Removing an earlier unnamed input keeps the later unnamed input's key across an unchanged anchor.
  const fBefore = parseNodes(
    '<input placeholder="one"><p>mid</p><input placeholder="two">',
  );
  const fAfter = parseNodes('<p>mid</p><input placeholder="two">');
  const fRev = reviseSource(fBefore, fAfter, { held: "/r1", arriving: "/r2" });
  assert.equal(fRev[1].key, fBefore[2].key);

  // 6. An edit that makes a sibling identical to a later one moves no node: the held
  // nodes the revision keeps stay in their order.
  const dBefore = parseNodes("<code>1,998</code> / <code>1,999</code> rows");
  const dAfter = parseNodes("<code>1,999</code> / <code>1,999</code> rows");
  const dRev = reviseSource(dBefore, dAfter, { held: "/r1", arriving: "/r2" });
  const heldKeys = dBefore.filter((n) => typeof n !== "string").map((n) => n.key);
  const keptAt = dRev
    .filter((n) => typeof n !== "string")
    .map((n) => heldKeys.indexOf(n.key))
    .filter((at) => at >= 0);
  assert.ok(keptAt.length > 0, "the revision keeps a held node");
  assert.deepEqual(
    keptAt,
    [...keptAt].sort((x, y) => x - y),
  );

  // 7. Editing the first of several identical unnamed controls leaves each later one on
  // its own node, and so on the words typed into it.
  const keysOf = (nodes) =>
    nodes.filter((n) => typeof n !== "string").map((n) => n.key);
  const eBefore = parseNodes("<input><input><input>");
  const eRev = reviseSource(
    eBefore,
    parseNodes('<input placeholder="x"><input><input>'),
    {
      held: "/r1",
      arriving: "/r2",
    },
  );
  assert.deepEqual(keysOf(eRev), keysOf(eBefore));

  // 8. Without a guess, only identity keeps a node: an edited paragraph, whether or not
  // another arrives beside it, is drawn anew, and so is an edited button, whether its
  // name is its own or one its group shares, while an unchanged input keeps its node,
  // and the words typed into it, beside an edited sibling. A page revision still pairs
  // the edited paragraph by place and the edited button by its name.
  const revise = (before, after, guess) =>
    reviseSource(before, parseNodes(after), { held: "/r1", arriving: "/r2" }, guess);
  const kept = (nodes, before) =>
    keysOf(nodes).map((key) => keysOf(before).indexOf(key));
  const link = (name, words = "") =>
    `<p>See <a href="https://example.com/${name}">${name}</a>.${words}</p>`;
  const lBefore = parseNodes(`<h2>Links</h2>${link("Bravo")}<p>End.</p>`);
  const crowded = `<h2>Links</h2>${link("Charlie")}${link("Bravo", " Revised.")}<p>End.</p>`;
  assert.deepEqual(kept(revise(lBefore, crowded, false), lBefore), [0, -1, -1, 2]);
  const edited = `<h2>Links</h2>${link("Bravo", " Revised.")}<p>End.</p>`;
  assert.deepEqual(kept(revise(lBefore, edited, false), lBefore), [0, -1, 2]);
  assert.deepEqual(kept(revise(lBefore, edited), lBefore), [0, 1, 2]);
  const book = (value) =>
    `<button form="f" name="book" value="${value}">Show ${value}</button>`;
  const sole = parseNodes(`<h2>A</h2>${book("bravo")}<p>End</p>`);
  const soleRevised = `<h2>A</h2>${book("charlie")}<p>End</p>`;
  assert.deepEqual(kept(revise(sole, soleRevised, false), sole), [0, -1, 2]);
  assert.deepEqual(kept(revise(sole, soleRevised), sole), [0, 1, 2]);
  const group = parseNodes(`<h2>A</h2>${book("bravo")}${book("delta")}<p>End</p>`);
  const groupRevised = `<h2>A</h2>${book("charlie")}${book("delta")}<p>End</p>`;
  assert.deepEqual(kept(revise(group, groupRevised, false), group), [0, -1, 2, 3]);
  assert.deepEqual(kept(revise(group, groupRevised), group), [0, 1, 2, 3]);
  const notes = (words) =>
    `<div id="notes"><p>${words}</p><label>Note <input name="note"></label></div>`;
  const nBefore = parseNodes(notes("Appendix."));
  const [nAfter] = revise(nBefore, notes("Revised appendix."), false);
  assert.equal(nAfter.key, nBefore[0].key);
  assert.deepEqual(kept(nAfter.children, nBefore[0].children), [-1, 1]);

  // 9. A page revision leaves a field with no `id`, and so the words typed into it, on
  // its own node when fields trade places, when a field or heading arrives beside it,
  // when it is renamed, when its twin and the words around them are edited, and when the
  // field before it goes while most of a long list is rewritten.
  const rows = (words) =>
    Array.from({ length: 300 }, (_, i) => `<p>Row ${i}.</p><p>${words} ${i}.</p>`).join(
      "",
    );
  for (const [held, incoming, places] of [
    [
      "<label>A<input></label><label>B<input></label>",
      "<label>B<input></label><label>A<input></label>",
      [1, 0],
    ],
    [
      '<input name="email">',
      '<input placeholder="Note"><input name="email" placeholder="Email">',
      [-1, 0],
    ],
    [
      '<input placeholder="Billing"><input placeholder="Shipping">',
      '<h2>Notes</h2><input placeholder="Billing note"><input placeholder="Shipping note"><input placeholder="Gift note">',
      [-1, 0, 1, -1],
    ],
    [
      '<input name="a"><input name="b">',
      '<input name="b" placeholder="B"><input name="a" placeholder="A">',
      [1, 0],
    ],
    ['<input name="email">', '<input name="address">', [0]],
    [
      "<input><input><p>Same.</p><p>One.</p>",
      '<input class="x"><input><p>Same.</p><p>Two.</p>',
      [0, 1, 2, 3],
    ],
    [
      `<input class="a"><h2>Rows</h2><input class="b">${rows("Old")}`,
      `<h2>Rows</h2><input class="c">${rows("New")}`,
      Array.from({ length: 602 }, (_, i) => i + 1),
    ],
  ]) {
    const before = parseNodes(held);
    assert.deepEqual(
      kept(revise(before, incoming), before),
      places,
      incoming.slice(0, 99),
    );
  }
});

test("Kept isolates page vs message scopes and Output waits for a message-authored producer", () => {
  const msgScope = { kind: "message", thread: "t1", message: "m1" };
  documentRuntime.registry.set(
    Kept.family({ id: "same", name: "open", tag: "lf-options", scope: "page" }),
    true,
  );
  documentRuntime.registry.set(
    Kept.family({ id: "same", name: "open", tag: "lf-options", scope: "msg:t1:m1" }),
    false,
  );
  assert.equal(
    readKeptMembers(readAtom, "lf-options", "same", ["open"], "page").open,
    true,
  );
  assert.equal(
    readKeptMembers(readAtom, "lf-options", "same", ["open"], "msg:t1:m1").open,
    false,
  );

  // Page producer published under #ed; message also authors #ed which has not published yet.
  const standing = Scope.makeUnsafe();
  const publish = (/** @type {any} */ scope, /** @type {string} */ text) =>
    Effect.runSync(
      outputProducer({ id: "ed", tag: "lf-editor", scope }).pipe(
        Scope.provide(standing),
      ),
    )({ text });
  publish(PAGE_OUTPUT_SCOPE, "page text");
  const msgNodes = parseNodes('<lf-editor id="ed"></lf-editor>', { scope: msgScope });
  const token = setSourceIndex(msgScope, indexSourceById(msgNodes));
  try {
    assert.equal(readWidgetOutput(readAtom, msgScope, "ed"), null);
    publish(msgScope, "msg text");
    assert.equal(readWidgetOutput(readAtom, msgScope, "ed")?.outputs.text, "msg text");
  } finally {
    dropSourceIndex(msgScope, token);
    Effect.runSync(Scope.close(standing, Exit.void));
  }
});

test("two anonymous widgets in one scope keep independent Seat identity, local state, readiness, and disposal", async () => {
  const Msg = UiSchema.TaggedEnum({
    Bump: {},
    Settle: {},
  });
  const AnonCounter = Html.component({
    name: "AnonCounter",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({ count: Schema.Number, waiting: Schema.Boolean }),
    message: Msg,
  }).make({
    init: ($) => ({
      count: 0,
      waiting: $.props.attrs?.hold === "yes",
    }),
    update: {
      Bump: ($) => $.evolve({ count: $.model.count + 1 }),
      Settle: ($) => $.evolve({ waiting: false }),
    },
    view: (h, model) =>
      h.div.children(
        model.waiting ? HoldPresentation(h, { key: "anon-hold" }) : null,
        h.button.class("bump").on("click", Msg.Bump()).children(String(model.count)),
        h.button.class("settle").on("click", Msg.Settle()).children("Done"),
      ),
  });
  adoptRegistry({
    "lf-anon-pair": {},
    $modules: { "lf-anon-pair": "widgets/lf-anon-pair.js" },
  });
  defineTestWidget("lf-anon-pair", AnonCounter);

  const initial = parseNodes(
    '<lf-anon-pair hold="yes"></lf-anon-pair><lf-anon-pair></lf-anon-pair>',
  );
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(body, initial);
  try {
    await settled();
    const [first, second] = [...body.querySelectorAll("lf-anon-pair")];
    assert.ok(first && second);
    // Second instance settled immediately; first holds presentation via HoldPresentation.
    assert.equal(second.hasAttribute("data-lf-rendered"), true);
    assert.equal(first.hasAttribute("data-lf-rendered"), false);
    assert.ok(
      readApplicationPresentation().pending.some((r) =>
        r.startsWith("seat:lf-anon-pair:"),
      ),
    );
    // Independent local state: clicking bump on first leaves second untouched.
    first.querySelector(".bump").click();
    await settled();
    assert.equal(first.querySelector(".bump").textContent, "1");
    assert.equal(second.querySelector(".bump").textContent, "0");
    // Releasing first's HoldPresentation settles its Seat and clears pending presentation.
    first.querySelector(".settle").click();
    await whenApplicationPresented();
    await settled();
    assert.equal(first.hasAttribute("data-lf-rendered"), true);
    assert.deepEqual(readApplicationPresentation().pending, []);
    // Revising to drop the second anonymous instance keeps the first instance's state alive.
    const revised = reviseSource(
      initial,
      parseNodes('<lf-anon-pair hold="yes"></lf-anon-pair>'),
      {
        held: "/r1",
        arriving: "/r2",
      },
    );
    tree.revise(revised);
    await settled();
    assert.equal(body.querySelectorAll("lf-anon-pair").length, 1);
    assert.equal(body.querySelector("lf-anon-pair .bump").textContent, "1");
  } finally {
    tree.close();
    body.remove();
  }
});

test("a pending task dispatched twice holds the page once, runs once and leaks no rendering hold", async () => {
  const unseated = document.createElement("div");
  document.body.append(unseated);
  // A thenable that starts its work each time it is asked, as a lazy one does.
  let runs = 0;
  const { promise, resolve } = Promise.withResolvers();
  const lazy = {
    then(
      /** @type {(value: unknown) => unknown} */ onLanded,
      /** @type {(reason: unknown) => unknown} */ onFailed,
    ) {
      runs += 1;
      return promise.then(onLanded, onFailed);
    },
  };
  try {
    const event = new PendingTaskEvent(lazy);
    unseated.dispatchEvent(event);
    unseated.dispatchEvent(event);
    assert.equal(renderingState().preparationsSettled, false);
    resolve();
    await whenApplicationPresented();
    assert.equal(renderingState().preparationsSettled, true);
    assert.deepEqual(readApplicationPresentation().pending, []);
    assert.equal(runs, 1);
  } finally {
    unseated.remove();
  }
});

test("widget A statically importing B that calls defineWidget and throws fails B's Seat", async () => {
  adoptRegistry({
    "lf-parent-a": {},
    "lf-dep-b": {},
    $modules: {
      "lf-parent-a": "widgets/lf-parent-a.js",
      "lf-dep-b": "widgets/lf-dep-b.js",
    },
  });
  registerTestWidgetSource(
    "lf-dep-b",
    `import { Effect, Exit, Html, Schema, Scope, UiSchema } from "/vendor/effect-ui.js";
     import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
     const DepB = Html.component({
       name: "DepB",
       props: Schema.Struct({ ...widgetProps }),
       model: Schema.Null,
       message: UiSchema.TaggedEnum({}),
     }).make({
       init: () => null,
       update: {},
       view: (h) => h.span.children("should not mount"),
     });
     defineWidget("lf-dep-b", DepB);
     throw new Error("module B failed after defineWidget");`,
  );
  registerTestWidgetSource(
    "lf-parent-a",
    `import "/widgets/lf-dep-b.js";
     export default {};`,
  );

  // Widget A statically imports B: B runs defineWidget and throws, rejecting A's import
  // without ever going through widget-loader's dynamic import of B.
  await assert.rejects(
    () => import("/widgets/lf-parent-a.js"),
    /module B failed after defineWidget/,
  );

  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    parseNodes('<lf-dep-b id="dep-b"><p>Authored fallback</p></lf-dep-b>'),
  );
  try {
    await settled();
    const el = body.querySelector("lf-dep-b");
    assert.ok(el);
    assert.equal(el.hasAttribute("data-lf-rendered"), false);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.match(
      el.querySelector(".lf-error")?.textContent ?? "",
      /module B failed after defineWidget/,
    );
    assert.doesNotMatch(el.textContent ?? "", /should not mount/);
  } finally {
    tree.close();
    body.remove();
  }
});

test("a task begun inside a declared widget with no module holds the waits on that widget", async () => {
  adoptRegistry({
    "lf-script-only": {},
    $modules: {},
  });
  const host = document.createElement("div");
  host.innerHTML =
    '<lf-script-only id="script-w"><button type="button">Run</button></lf-script-only>';
  document.body.append(host);
  const staged = stageWidgetDescriptors(host);
  const prior = applicationState.peek().document;
  applicationState.captureDocument({
    ...prior,
    descriptors: new Map([...prior.descriptors, ...staged]),
  });
  const button = host.querySelector("button");
  assert.ok(button);
  const { promise, resolve } = Promise.withResolvers();
  try {
    button.dispatchEvent(new PendingTaskEvent(promise));
    assert.equal(applicationRegionsPresented(["widget:script-w:render"]), false);
    resolve();
    await whenApplicationPresented();
    await settled();
    assert.equal(applicationRegionsPresented(["widget:script-w:render"]), true);
  } finally {
    host.remove();
  }
});

test("CodeBlock Mount dresses <pre> on initial mount, new revisions, and markup changes while preserving unchanged blocks", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const initial = parseNodes(
    '<pre id="kept" style="--lf-code-block: 1"><code>one\n  two\n</code></pre>' +
      '<pre id="rewritten" style="--lf-code-block: 1"><code>alpha\n  beta\n</code></pre>',
  );
  const tree = mountTree(host, initial);
  try {
    await settled();
    await whenApplicationPresented();
    const keptLine = host.querySelector("#kept [data-lf-pre-line]");
    assert.ok(keptLine, "initial mount boxes lines without a global callback");
    assert.equal(host.querySelectorAll("#rewritten [data-lf-pre-line]").length, 2);

    // Revising #rewritten, adding #added, and changing only an attribute on #kept
    // keeps #kept's boxed nodes intact while boxing #rewritten and #added.
    const revised = reviseSource(
      initial,
      parseNodes(
        '<pre id="kept" data-note="1" style="--lf-code-block: 1"><code>one\n  two\n</code></pre>' +
          '<pre id="rewritten" style="--lf-code-block: 1"><code>alpha\n  beta\n    gamma\n</code></pre>' +
          '<pre id="added" style="--lf-code-block: 1"><code>fresh\n  block\n</code></pre>',
      ),
      { held: null, arriving: null },
    );
    tree.revise(revised);
    await settled();
    await whenApplicationPresented();
    assert.equal(
      host.querySelector("#kept [data-lf-pre-line]"),
      keptLine,
      "unchanged markup preserves existing line boxes even when an attribute changes",
    );
    assert.equal(host.querySelector("#kept")?.getAttribute("data-note"), "1");
    assert.equal(host.querySelectorAll("#rewritten [data-lf-pre-line]").length, 3);
    assert.equal(
      host.querySelector("#rewritten")?.textContent,
      "alpha\n  beta\n    gamma\n",
    );
    assert.equal(host.querySelectorAll("#added [data-lf-pre-line]").length, 2);
  } finally {
    tree.close();
    host.remove();
  }
});

const tokenRangesIn = (root) => {
  const found = [];
  for (const [name, highlight] of CSS.highlights) {
    if (!name.startsWith("lf-syntax-")) continue;
    for (const range of highlight) {
      if (root.contains(range.startContainer))
        found.push([
          name,
          range.startContainer.data.slice(range.startOffset, range.endOffset),
        ]);
    }
  }
  return found;
};

test("the page presents once code drawn outside every widget, a custom element's included, is dressed", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const block =
    '<pre style="--lf-code-block: 1"><code class="language-json">{"a": 1}\n</code></pre>';
  const tree = mountTree(host, parseNodes(`${block}<x-callout>${block}</x-callout>`));
  try {
    assert.equal(renderingState().preparationsSettled, false);
    assert.equal(applicationPresented(), false);
    await whenApplicationPresented();
    const codes = [...host.querySelectorAll("code")];
    assert.equal(codes.length, 2);
    for (const code of codes) {
      assert.equal(code.getAttribute("data-lf-syntax"), "json");
      assert.equal(code.querySelectorAll("[data-lf-pre-line]").length, 1);
      assert.ok(tokenRangesIn(code).length > 0);
    }
    await settled();
    assert.equal(renderingState().preparationsSettled, true);
  } finally {
    tree.close();
    host.remove();
  }
});

test("code a widget draws holds that widget's drawing until it is dressed", async () => {
  adoptRegistry({
    "lf-holds-code": {},
    $modules: { "lf-holds-code": "widgets/lf-holds-code.js" },
  });
  defineTestWidget(
    "lf-holds-code",
    Html.component({
      name: "HoldsCode",
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.children(drawSource(h, h.props.children ?? [])),
    }),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(
    host,
    parseNodes(
      '<lf-holds-code id="holds"><pre style="--lf-code-block: 1">' +
        '<code class="language-json">{"a": 1}\n</code></pre></lf-holds-code>',
    ),
  );
  try {
    await whenApplicationRegionsPresented(["widget:holds:render"]);
    const widget = host.querySelector("lf-holds-code");
    assert.equal(widget?.hasAttribute("data-lf-rendered"), true);
    const code = widget.querySelector("div code");
    assert.equal(code?.getAttribute("data-lf-syntax"), "json");
  } finally {
    tree.close();
    host.remove();
  }
});

test("CodeBlock unmount clears highlights synchronously, keeps lf-syntax-* separate from lf-token-*, and detached blocks add no ranges", async () => {
  const { clearHighlights, highlightBlocks } =
    await import("/runtime/readings/syntax.js");
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(
    host,
    parseNodes(
      '<pre style="--lf-code-block: 1"><code class="language-json">{"mounted": 1}\n</code></pre>',
    ),
  );
  try {
    await settled();
    await whenApplicationPresented();
    const code = host.querySelector("code");
    assert.ok(code);
    assert.ok(tokenRangesIn(code).length > 0);
    // Plain code blocks use `lf-syntax-*`, never `lf-text-document`'s windowed `lf-token-*`.
    assert.equal(
      [...CSS.highlights.keys()].some((name) => name.startsWith("lf-token-")),
      false,
    );

    // Unmounting CodeBlock removes its ranges synchronously.
    tree.close();
    assert.deepEqual(tokenRangesIn(code), []);

    // Dressing detached blocks (such as Markdown preview fragments discarded during
    // reconciliation) registers no highlight ranges and leaks nothing.
    const detached = document.createElement("div");
    detached.innerHTML =
      '<pre style="--lf-code-block: 1"><code class="language-json">{"detached": 1}</code></pre>';
    await highlightBlocks(detached);
    const detachedCode = detached.querySelector("code");
    assert.ok(detachedCode);
    assert.equal(detachedCode.getAttribute("data-lf-syntax"), null);
    assert.deepEqual(tokenRangesIn(detached), []);

    // Re-dressing a container after replacing its children cleans only that container's
    // old ranges without scanning unrelated painted blocks.
    const container = document.createElement("div");
    container.innerHTML =
      '<pre style="--lf-code-block: 1"><code class="language-json">{"first": 1}</code></pre>';
    document.body.append(container);
    try {
      await highlightBlocks(container);
      const firstCode = container.querySelector("code");
      assert.ok(firstCode && tokenRangesIn(firstCode).length > 0);
      container.innerHTML =
        '<pre style="--lf-code-block: 1"><code class="language-json">{"second": 2}</code></pre>';
      await highlightBlocks(container);
      assert.deepEqual(tokenRangesIn(firstCode), []);
      assert.ok(tokenRangesIn(container).some(([, text]) => text.includes("second")));
    } finally {
      clearHighlights(container);
      container.remove();
    }
  } finally {
    tree.close();
    host.remove();
  }
});

test("highlightBlocks keeps text nodes untouched, awaits in-flight passes, re-colours on rewrites, and cleans up removed ranges", async () => {
  const { clearHighlights, highlightBlocks } =
    await import("/runtime/readings/syntax.js");
  const { boxLines } = await import("/runtime/readings/code-lines.js");
  const host = document.createElement("div");
  host.innerHTML =
    '<pre style="--lf-code-block: 1"><code class="language-json">{"a": 1}</code></pre>';
  document.body.append(host);
  try {
    const code = host.querySelector("code");
    assert.ok(code);
    const originalText = code.firstChild;
    const first = highlightBlocks(host);
    const second = highlightBlocks(host);
    await second;
    assert.equal(code.firstChild, originalText, "original text node stays untouched");
    assert.equal(code.getAttribute("data-lf-syntax"), "json");
    assert.ok(
      tokenRangesIn(code).some(([, text]) => text.includes("a")),
      "second concurrent call waits for tokens to land",
    );
    await first;

    // Repeated calls are idempotent and do not duplicate ranges.
    const countBefore = tokenRangesIn(code).length;
    await highlightBlocks(host);
    assert.equal(tokenRangesIn(code).length, countBefore);
    assert.equal(code.firstChild, originalText);

    // Splitting text nodes via boxLines invalidates previous StaticRanges and re-colours.
    code.textContent = '{"a": 1}\n{"b": 2}\n';
    await highlightBlocks(host);
    boxLines(host);
    await highlightBlocks(host);
    assert.equal(host.querySelectorAll("[data-lf-pre-line]").length, 2);
    const splitTokens = tokenRangesIn(code);
    assert.ok(splitTokens.some(([, text]) => text.includes("a")));
    assert.ok(splitTokens.some(([, text]) => text.includes("b")));

    // Text rewrites replace stale ranges even when data-lf-syntax stays set.
    code.textContent = '{"c": 3}';
    await highlightBlocks(host);
    const rewritten = tokenRangesIn(code);
    assert.ok(
      rewritten.some(([, text]) => text.includes("c")),
      "rewritten text re-colours even when data-lf-syntax stayed set",
    );
    assert.ok(
      !rewritten.some(([, text]) => text.includes("a")),
      "stale ranges from the previous text are removed",
    );

    // Removing the language clears ranges and data-lf-syntax.
    code.removeAttribute("class");
    await highlightBlocks(host);
    assert.equal(code.getAttribute("data-lf-syntax"), null);
    assert.deepEqual(tokenRangesIn(code), []);
  } finally {
    clearHighlights(host);
    host.remove();
  }
});
