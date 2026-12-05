/* The page drawn as one Effect UI tree (readings/authored-tree.js), and the seats it
   draws for widgets (effect-widget.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Html, Schema, Scope, UiSchema } from "/vendor/effect-ui.js";
import {
  authored,
  authoredChildren,
  authoredProps,
  defineWidget,
  outlet,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountTree, sourceChildren } from "/runtime/readings/authored-tree.js";
import { mountRoot } from "/runtime/readings/effect-root.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// The source of `html`, each element keyed by its id where it has one, so a second
// source names the same elements.
const sourceOf = (html) => {
  const doc = document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  let fresh = 0;
  return sourceChildren(doc.body.childNodes, (el) => el.id || `n${++fresh}`);
};

const component = (name, props, view) =>
  Html.component({
    name,
    props: Schema.Struct({ ...widgetProps, ...props }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({ init: () => ({}), update: {}, view });

defineWidget(
  "x-tree-shout",
  component("Shout", { words: Schema.String }, (h) =>
    h.b.class("shout").children(h.props.words.toUpperCase()),
  ),
  { inputs: (element) => ({ words: element.getAttribute("words") ?? "" }) },
);

test("a tree seats a widget, draws its author's children after the seat, and keeps both across a revision", async () => {
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    sourceOf(
      '<p id="p">hi <x-tree-shout id="s" words="hello"><i id="i">a</i></x-tree-shout></p>',
    ),
  );
  try {
    await settled();
    const shout = /** @type {Element} */ (body.querySelector("x-tree-shout"));
    const kept = shout.querySelector("i");
    assert.ok(shout.firstElementChild?.hasAttribute("data-lf-seat"));
    assert.equal(shout.querySelector(".shout")?.textContent, "HELLO");
    assert.equal(kept?.textContent, "a");
    tree.revise(
      sourceOf(
        '<p id="p">hi <x-tree-shout id="s" words="bye"><i id="i">a</i></x-tree-shout></p>',
      ),
    );
    await settled();
    assert.equal(body.querySelector("x-tree-shout"), shout);
    assert.equal(shout.querySelector("i"), kept);
    assert.equal(shout.querySelector(".shout")?.textContent, "BYE");
  } finally {
    tree.close();
    body.remove();
  }
});

// A node the runtime puts among the tree's nodes, as a composer seated in an outlet, is
// no part of the source, so a revision that leaves its parent's source alone keeps it.
test("a node the runtime put among the tree's nodes stays through a revision beside it", async () => {
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(body, sourceOf('<div id="outlet"></div><p id="p">Before</p>'));
  try {
    await settled();
    const editors = [body.querySelector("#outlet"), body].map((parent) => {
      const editor = document.createElement("textarea");
      editor.value = "Unsent";
      parent?.append(editor);
      return editor;
    });
    tree.revise(sourceOf('<div id="outlet"></div><p id="p">After</p>'));
    await settled();
    assert.equal(body.querySelector("#p")?.textContent, "After");
    for (const editor of editors) {
      assert.equal(editor.isConnected, true);
      assert.equal(editor.value, "Unsent");
    }
  } finally {
    tree.close();
    body.remove();
  }
});

// A widget that places its author's children reads them again once they stand placed,
// so a child its outlet never takes would move its reading on every draw, without end.
let placings = 0;
defineWidget(
  "x-tree-places",
  component("Places", { ...authoredProps, count: Schema.Number }, (h) => {
    placings++;
    return h.section.children(
      h.p.class("count").children(String(h.props.count)),
      outlet(h, h.div.class("stage"), [0, 1, 2]),
    );
  }),
  { inputs: (element) => ({ count: authoredChildren(element).length }) },
);

test("a widget's outlet places the author's loose words, and the widget settles", async () => {
  placings = 0;
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    sourceOf("<x-tree-places>loose <b>bold</b> tail</x-tree-places>"),
  );
  try {
    for (let turn = 0; turn < 5; turn++) await settled();
    const stage = /** @type {Element} */ (body.querySelector(".stage"));
    assert.equal(stage.textContent, "loose bold tail");
    assert.equal(body.querySelector(".count")?.textContent, "3");
    assert.ok(placings < 5, `drew ${placings} times`);
  } finally {
    tree.close();
    body.remove();
  }
});

// A widget another widget's view draws by its tag stands in that view's tree, which
// owns its children: the widget draws beside them in a seat of its own.
test("a widget another view draws keeps the children that view draws", async () => {
  const Outer = Html.component({
    name: "Outer",
    props: Schema.Struct({ words: Schema.String }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.div.children(
        h
          .el("x-tree-shout")
          .key("inner")
          .attr("words", "inner")
          .children(h.span.class("kid").children(h.props.words)),
      ),
  });
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(Outer, { words: "one" }, container, { key: "outer" }).pipe(
      Scope.provide(scope),
    ),
  );
  try {
    await settled();
    const inner = container.querySelector("x-tree-shout");
    assert.equal(inner?.querySelector(".shout")?.textContent, "INNER");
    root.setProps({ words: "two" });
    await settled();
    assert.equal(container.querySelector("x-tree-shout"), inner);
    assert.deepEqual(
      [...container.querySelectorAll(".kid")].map((kid) => kid.textContent),
      ["two"],
    );
  } finally {
    container.remove();
  }
});

test("a widget no tree draws draws in a tree of its own and keeps the author's children", async () => {
  const shout = document.createElement("x-tree-shout");
  shout.setAttribute("words", "own");
  shout.innerHTML = "<i>kept</i>";
  const kept = shout.firstElementChild;
  document.body.append(shout);
  try {
    assert.equal(shout.querySelector(".shout")?.textContent, "OWN");
    assert.equal(shout.querySelector("i"), kept);
  } finally {
    shout.remove();
  }
});

// Every widget draws in the page's document, so a reader that takes the author's blocks
// from it, such as Copy on a code block or a heading's link, asks whose each one is.
defineWidget(
  "x-tree-listing",
  component("Listing", { ...authoredProps }, (h) =>
    h.div.children(
      h.pre.class("drawn").children(h.code.children("drawn")),
      authored(h),
    ),
  ),
  {},
);

test("a block a widget draws is not the author's, and one its outlet places is", async () => {
  const { authorWrote } = await import("/runtime/base/ui-marks.js");
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    sourceOf(
      '<pre id="page"><code>page</code></pre><x-tree-listing><pre id="placed"><code>placed</code></pre></x-tree-listing>',
    ),
  );
  try {
    await settled();
    const block = (selector) => /** @type {Element} */ (body.querySelector(selector));
    assert.equal(authorWrote(block("#page")), true);
    assert.equal(authorWrote(block("#placed")), true);
    assert.equal(authorWrote(block("pre.drawn")), false);
    assert.equal(authorWrote(block("pre.drawn code").firstChild), false);
  } finally {
    tree.close();
    body.remove();
  }
});

// A page's script runs after the tree's first draw, so a widget it defines arrives
// after the tree drew its elements, here inside another widget's outlet too.
test("a widget defined after the tree drew it is seated in that tree", async () => {
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    sourceOf(
      '<x-tree-late id="loose"><i>kept</i></x-tree-late><x-tree-places><x-tree-late id="placed"><label><input type="radio" name="f"> F</label></x-tree-late></x-tree-places>',
    ),
  );
  try {
    await settled();
    assert.equal(body.querySelectorAll("[data-lf-seat]").length, 1);
    placings = 0;
    defineWidget(
      "x-tree-late",
      component("Late", { ...authoredProps }, (h) =>
        h.figure.children(h.figcaption.class("late").children(authored(h))),
      ),
      {},
    );
    for (let turn = 0; turn < 5; turn++) await settled();
    for (const id of ["loose", "placed"]) {
      const late = /** @type {Element} */ (body.querySelector(`#${id}`));
      const seats = [...late.children].filter((child) =>
        child.hasAttribute("data-lf-seat"),
      );
      assert.equal(seats.length, 1, `#${id} stands in one seat`);
      assert.ok(late.querySelector(".late"));
    }
    assert.equal(body.querySelector("#loose .late i")?.textContent, "kept");
    assert.equal(body.querySelectorAll("#placed input[type=radio]").length, 1);
    assert.ok(body.querySelector("#placed .late input[type=radio]"));
    assert.ok(placings < 5, `the outer widget drew ${placings} times`);
  } finally {
    tree.close();
    body.remove();
  }
});

// A widget's view may act on the author's nodes it reads, as a playground wires the
// page's buttons, so it reads them again where a widget inside it draws them anew.
test("a widget reads the author's nodes again as a widget inside it places them", async () => {
  /** @type {Element | null} */
  let read = null;
  defineWidget(
    "x-tree-reader",
    component("Reader", { ...authoredProps, found: Schema.Boolean }, (h) =>
      h.div.children(authored(h)),
    ),
    {
      inputs: (element) => {
        read = element.querySelector("button.save");
        return { found: read !== null };
      },
    },
  );
  const body = document.createElement("div");
  document.body.append(body);
  const tree = mountTree(
    body,
    sourceOf(
      '<x-tree-reader><x-tree-caption><button class="save">Save</button></x-tree-caption></x-tree-reader>',
    ),
  );
  try {
    await settled();
    assert.equal(read, body.querySelector("button.save"));
    // Defined once the reader has read, as a page's script defines its widget.
    defineWidget(
      "x-tree-caption",
      component("Caption", { ...authoredProps }, (h) =>
        h.figure.children(h.figcaption.class("caption").children(authored(h))),
      ),
      {},
    );
    for (let turn = 0; turn < 5; turn++) await settled();
    const button = body.querySelector(".caption button.save");
    assert.ok(button);
    assert.equal(read, button);
  } finally {
    tree.close();
    body.remove();
  }
});
