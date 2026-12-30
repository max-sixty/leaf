/* Single-tree `AuthoredTree`, `Seat`, `walkSource`, `reviseSource`,
   and scoped `Kept`/`Output` invariants (Phase 2 regression coverage). */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Exit, Html, Schema, Scope, UiSchema } from "/vendor/effect-ui.js";
import {
  Busy,
  drawRoot,
  drawSource,
  Kept,
  widgetProps,
} from "/runtime/effect-widget.js";
import { defineTestWidget, registerTestWidgetSource } from "./test-widgets.mjs";
import { settled } from "./timing.mjs";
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
import { indexSource, PAGE_OUTPUT_SCOPE } from "/runtime/state/page-source.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { readKeptMembers } from "/runtime/state/tab-store.js";
import {
  outputProducer,
  readWidgetOutput,
  setMessageIndexes,
} from "/runtime/state/widget-output.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { addressableLabelWith } from "/runtime/readings/addressable-names.js";
import { readingRegionOfBody } from "/runtime/readings/reading-regions.js";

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
      drawRoot(h, (root) =>
        root.children(
          h.div.class("nest-inner").children(drawSource(h, h.props.children ?? [])),
        ),
      ),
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
      drawRoot(h, (root) =>
        root.children(
          h.div
            .attr("data-lf-authored", "")
            .children(drawSource(h, h.props.children ?? [])),
        ),
      ),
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
  const expected = ["Ship it ", { tag: "em", children: ["now"] }];
  assert.deepEqual(addressableLabelWith(readAtom, said), expected);
  assert.deepEqual(
    addressableLabelWith(readAtom, body.querySelector("#said")),
    expected,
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
    view: (h) => drawRoot(h, (root) => root.children(h.div)),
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

test("data-lf-authored marks authored content and distinguishes it from widget-drawn blocks", async () => {
  const { isAuthoredNode } = await import("/runtime/base/ui-marks.js");
  const Listing = Html.component({
    name: "TreeListing",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.div.children(
            h.pre.class("drawn").children(h.code.children("drawn")),
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
        ),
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
    assert.equal(isAuthoredNode(body.querySelector("#page")), true);
    assert.equal(isAuthoredNode(body.querySelector("#placed")), true);
    assert.equal(isAuthoredNode(body.querySelector("pre.drawn")), false);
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
  assert.equal(indexSource(preNodes).byId.has("q"), true);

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
  assert.equal(indexSource(mathNodes).byId.has("inside-math"), true);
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
  const source = indexSource(parseNodes(markup)).byId;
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

test("walkSource marks the direct children a holder's views.members selector matches, as CSS matches them, and a revision follows them", () => {
  const walk = (steps) =>
    parseNodes(
      `<lf-chained><style>p {}</style><section id="a"><p id="inner">In</p></section><p id="b">B</p></lf-chained>` +
        `<lf-steps>${steps}</lf-steps>`,
      {
        declarations: {
          "lf-chained": { views: { members: ":not(script):not(style)" } },
          "lf-steps": { views: { members: "[id^='step-'] + [id^='step-']" } },
        },
      },
    );
  const members = (nodes, tag) =>
    nodes
      .find((node) => typeof node !== "string" && node.tag === tag)
      .children.filter((node) => node.view)
      .map((node) => node.attrs.id);
  const nodes = walk(`<p id="step-1">1</p><p id="step-2">2</p><p id="aside">3</p>`);
  assert.deepEqual(members(nodes, "lf-chained"), ["a", "b"]);
  assert.deepEqual(members(nodes, "lf-steps"), ["step-2"]);
  assert.equal(indexSource(nodes).byId.get("inner").view, undefined);
  // A step written before the first makes it a member, though it reads as it did.
  const revised = reviseSource(
    nodes,
    walk(`<p id="step-0">0</p><p id="step-1">1</p><p id="step-2">2</p>`),
    { held: null, arriving: null },
  );
  assert.deepEqual(members(revised, "lf-steps"), ["step-1", "step-2"]);
});

test("walkSource lets SVG href win over xlink:href regardless of attribute order", () => {
  const nodes = parseNodes(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">` +
      `<use id="href-first" href="#modern" xlink:href="#legacy"></use>` +
      `<use id="xlink-first" xlink:href="#legacy" href="#modern"></use>` +
      `<use id="xlink-only" xlink:href="#legacy"></use>` +
      `</svg>`,
  );
  const { byId } = indexSource(nodes);
  assert.equal(byId.get("href-first")?.attrs.href, "#modern");
  assert.equal(byId.get("xlink-first")?.attrs.href, "#modern");
  assert.equal(byId.get("xlink-only")?.attrs.href, "#legacy");
});

test("reviseSource tracks inReadonly, shadow changes, literal percent values, multi-revision URLs, and interval-anchored unnamed inputs, uncrossed duplicate pairing, and what a changed element keeps", () => {
  const declarations = {
    "lf-sample": { demo: true },
    "lf-options": {},
  };
  // 1. Inherited `inReadonly` change must not reuse the old child.
  const exBefore = parseNodes(
    '<lf-sample id="s" interactive><lf-options id="q"></lf-options></lf-sample>',
    { declarations },
  );
  const exAfter = parseNodes(
    '<lf-sample id="s"><lf-options id="q"></lf-options></lf-sample>',
    { declarations },
  );
  const exRev = reviseSource(exBefore, exAfter, { held: "/r1", arriving: "/r2" });
  assert.equal(exRev[0].children[0].inReadonly, true);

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

  // 7. An element that changed, with no `id`, keeps the node of one of its kind in its
  // place. A changed link, button or field is drawn anew there, whatever its `name`, so
  // the user's press or the words they typed never end up on another.
  const keysOf = (nodes) =>
    nodes.filter((n) => typeof n !== "string").map((n) => n.key);
  const kept = (nodes, before) =>
    keysOf(nodes).map((key) => keysOf(before).indexOf(key));
  const rows = (words) =>
    Array.from({ length: 300 }, (_, i) => `<p>Row ${i}.</p><p>${words} ${i}.</p>`).join(
      "",
    );
  for (const [held, incoming, places] of [
    // Fields that trade places take their nodes along.
    [
      "<label>A<input></label><label>B<input></label>",
      "<label>B<input></label><label>A<input></label>",
      [1, 0],
    ],
    // Editing the first of several identical fields leaves each later one alone.
    ["<input><input><input>", '<input placeholder="x"><input><input>', [-1, 1, 2]],
    [
      '<input name="email">',
      '<input placeholder="Note"><input name="email" placeholder="Email">',
      [-1, -1],
    ],
    [
      '<button name="book" value="bravo">Bravo</button><button name="book" value="delta">Delta</button>',
      '<button name="book" value="charlie">Charlie</button><button name="book" value="delta">Delta</button>',
      [-1, 1],
    ],
    ["<div contenteditable>One</div>", "<div contenteditable>Two</div>", [-1]],
    ['<a href="/b">Guide</a>', '<a href="/c">Guide</a>', [-1]],
    ["<h2>A</h2><p>One.</p>", "<h2>A</h2><h3>B</h3><p>Two.</p>", [0, -1, 1]],
    // A section that gains or changes an `id` keeps its node, and what a script drew
    // there, where its words or an `id` inside it say which one it is.
    [
      "<p>Mon.</p><p>Tue.</p>",
      '<p id="week">Week.</p><p id="mon">Mon.</p><p id="tue">Tue.</p>',
      [-1, 0, 1],
    ],
    [
      '<section><p>Sums.</p><output id="total"></output></section>',
      '<section><p>New.</p></section><section id="sums"><p>The sums.</p><output id="total"></output></section>',
      [-1, 0],
    ],
    [
      '<section id="cost"><p>One.</p><output id="total"></output></section>',
      '<section id="sums"><p>Two.</p><output id="total"></output></section>',
      [0],
    ],
    // Nothing says so of these, and another's node would bring the words typed there.
    ["<p>One.</p>", '<p id="new">New.</p>', [-1]],
    ['<input id="email">', '<input id="phone">', [-1]],
    ['<a href="/b"><b id="x">B</b></a>', '<a href="/c"><b id="x">B</b></a>', [-1]],
    // An unchanged sibling still bounds the guess where most of a long list is rewritten.
    [
      `<div class="a"></div><h2>Rows</h2><div class="b"></div>${rows("Old")}`,
      `<h2>Rows</h2><div class="c"></div>${rows("New")}`,
      Array.from({ length: 602 }, (_, i) => i + 1),
    ],
  ]) {
    const before = parseNodes(held);
    const after = reviseSource(before, parseNodes(incoming), {
      held: "/r1",
      arriving: "/r2",
    });
    assert.deepEqual(kept(after, before), places, incoming.slice(0, 99));
  }
});

test("Kept isolates page vs message scopes and Output waits for a message-authored producer", async () => {
  const msgScope = { kind: "message", thread: "t1", message: "m1" };
  documentRuntime.registry.set(
    Kept.family({ id: "same", name: "open", tag: "lf-options", scope: "page" }),
    true,
  );
  documentRuntime.registry.set(
    Kept.family({ id: "same", name: "open", tag: "lf-options", scope: "msg:t1:m1" }),
    false,
  );
  assert.equal(readKeptMembers(readAtom, "same", ["open"], "page").open, true);
  assert.equal(readKeptMembers(readAtom, "same", ["open"], "msg:t1:m1").open, false);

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
  setMessageIndexes([[msgScope, indexSource(msgNodes)]]);
  try {
    assert.equal(readWidgetOutput(readAtom, msgScope, "ed"), null);
    publish(msgScope, "msg text");
    assert.equal(readWidgetOutput(readAtom, msgScope, "ed")?.outputs.text, "msg text");
  } finally {
    setMessageIndexes([[msgScope, null]]);
    await Effect.runPromise(Scope.close(standing, Exit.void));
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
      drawRoot(h, (root) =>
        root.children(
          h.div.children(
            model.waiting ? Busy(h, { key: "anon-hold" }) : null,
            h.button
              .class("bump")
              .on("click", Msg.Bump())
              .children(String(model.count)),
            h.button.class("settle").on("click", Msg.Settle()).children("Done"),
          ),
        ),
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
    // Second instance settled immediately; first holds presentation via Busy.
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
    // Releasing first's Busy settles its Seat and clears pending presentation.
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
      view: (h) =>
        drawRoot(h, (root) =>
          root.children(h.div.children(drawSource(h, h.props.children ?? []))),
        ),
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

test("code on a page whose theme marks no code blocks keeps the author's colors", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(
    host,
    parseNodes('<pre><code class="language-json">{"a": 1}\n</code></pre>'),
  );
  try {
    await settled();
    await whenApplicationPresented();
    const code = host.querySelector("code");
    assert.ok(code);
    assert.equal(code.getAttribute("data-lf-syntax"), null);
    assert.deepEqual(tokenRangesIn(code), []);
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

    // Text rewrites replace stale ranges even when data-lf-syntax stays set. The
    // rewrite detaches the previous nodes, so their stale ranges are sought on them.
    const previous = [...code.childNodes];
    code.textContent = '{"c": 3}';
    await highlightBlocks(host);
    assert.ok(
      tokenRangesIn(code).some(([, text]) => text.includes("c")),
      "rewritten text re-colours even when data-lf-syntax stayed set",
    );
    assert.deepEqual(
      previous.flatMap((node) => tokenRangesIn(node)),
      [],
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

test("a link into the page that scrolls holds its reading region beside its card", async () => {
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    parseNodes(
      '<a href="#there" data-lf-scroll="named">Words</a><p id="there">There</p>',
    ),
  );
  await settled();
  const link = body.querySelector("a");
  assert.equal(readingRegionOfBody(link)?.body, link);
  tree.close();
  body.remove();
});

test("non-template holdsMarkup nodes draw real child elements without advancing keys, indexing, or mounting seats inside", async () => {
  const seenKeys = [];
  let seq = 0;
  const nodes = parseNodes(
    '<pre id="code"><code><a id="inner-link" href="https://example.com/">Docs</a>' +
      '<lf-unknown id="inner-custom">x</lf-unknown>' +
      '<template id="inner-tmpl"><span>keep</span></template>' +
      "<script>window.__ran = true;</script></code></pre>" +
      '<p id="after"><code class="language-math">x^2</code></p>' +
      '<template id="outer-tmpl"><em>raw</em></template>',
    {
      keyOf: () => {
        const key = `~${++seq}`;
        seenKeys.push(key);
        return key;
      },
    },
  );
  // Only <pre>, <p>, <code class="language-math">, and outer <template> advance keys.
  assert.deepEqual(seenKeys, ["~1", "~2", "~3", "~4"]);
  const index = indexSource(nodes);
  assert.equal(index.byId.has("code"), true);
  assert.equal(index.byId.has("inner-link"), false);
  assert.equal(index.byId.has("inner-custom"), false);
  assert.equal(index.byId.has("inner-tmpl"), false);
  const [pre, , outerTmpl] = nodes;
  assert.deepEqual(pre.children, []);
  assert.equal(outerTmpl.markup, "<em>raw</em>");

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, nodes);
  try {
    await settled();
    await whenApplicationPresented();
    const link = host.querySelector("#inner-link");
    assert.ok(link);
    assert.equal(link.getAttribute("target"), null);
    assert.equal(link.getAttribute("data-lf-external"), null);
    assert.equal(host.querySelector("#inner-custom")?.textContent, "x");
    assert.equal(host.querySelector("#inner-tmpl")?.innerHTML, "<span>keep</span>");
    assert.equal(host.querySelector("#code script"), null);
    assert.equal(host.querySelector("#outer-tmpl")?.innerHTML, "<em>raw</em>");
    assert.equal(host.querySelector("code.language-math")?.textContent, "x^2");
  } finally {
    tree.close();
    host.remove();
  }
});

test("revising non-template markup across structural changes redraws cleanly without stale DOM errors", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const rev1 = parseNodes(
    '<pre id="swap" style="--lf-code-block: 1"><code>one\n  two\n</code></pre>',
  );
  const tree = mountTree(host, rev1);
  try {
    await settled();
    await whenApplicationPresented();
    const swap = host.querySelector("#swap");
    assert.ok(swap);
    assert.equal(host.querySelectorAll("#swap [data-lf-pre-line]").length, 2);

    const rev2 = reviseSource(
      rev1,
      parseNodes('<pre id="swap" style="--lf-code-block: 1">plain\n  text\n</pre>'),
      { held: null, arriving: null },
    );
    tree.revise(rev2);
    await settled();
    await whenApplicationPresented();
    assert.equal(host.querySelector("#swap"), swap, "rewriting markup keeps the <pre>");
    assert.equal(host.querySelector("#swap code"), null);
    assert.equal(host.querySelector("#swap")?.textContent, "plain\n  text\n");
    assert.equal(host.querySelectorAll("#swap [data-lf-pre-line]").length, 2);

    const rev3 = reviseSource(
      rev2,
      parseNodes(
        '<pre id="swap" style="--lf-code-block: 1"><code class="language-json">{"ok": true}\n</code></pre>',
      ),
      { held: null, arriving: null },
    );
    tree.revise(rev3);
    await settled();
    await whenApplicationPresented();
    assert.equal(
      host.querySelector("#swap"),
      swap,
      "subsequent rewrite keeps the <pre>",
    );
    assert.equal(
      host.querySelector("#swap code")?.getAttribute("data-lf-syntax"),
      "json",
    );
    assert.equal(host.querySelector("#swap")?.textContent, '{"ok": true}\n');
    assert.ok(tokenRangesIn(host.querySelector("#swap")).length > 0);
  } finally {
    tree.close();
    host.remove();
  }
});
