/* The page's wait for drawing Leaf's tree doesn't do (`host/pending-tasks.ts`): what a
   `pending-task` from a custom element holds, wherever the element stands, and where its
   failure shows. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Component,
  Effect,
  Exit,
  Html,
  Schema,
  Scope,
  UiAtom,
} from "/vendor/effect-ui.js";
import "./boot.mjs";
import { mountTree } from "./mount-tree.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { observePreparations, renderingState } from "/runtime/base/rendering.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { renderHost, renderSource, widgetProps } from "/runtime/effect-widget.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { widgetHostLayer } from "/runtime/host/widget-host.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import { DrawingScope } from "/runtime/readings/widget-primitives.js";
import { drawNodes, freshKey, walkSource } from "/runtime/readings/authored-tree.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  applicationPresented,
  applicationRegionsPresented,
  applicationState,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
} from "/runtime/state/semantic-state.js";
import "./first-answer.mjs";
import { settled } from "./timing.mjs";

const declarations = {
  "lf-plain": {},
  "lf-bound": {
    inputs: { data: { source: "source", property: "value", contract: "json/v1" } },
  },
};
adoptRegistry({
  ...declarations,
  // An idiom, which declares no element.
  div: {},
  $modules: { "lf-plain": "widgets/lf-plain.js", "lf-bound": "widgets/lf-bound.js" },
});
applicationState.identify(1);

// A widget that draws its authored children beside the value it is given.
for (const tag of Object.keys(declarations))
  defineTestWidget(
    tag,
    Html.component({
      name: tag,
      props: Schema.Struct({
        ...widgetProps,
        ...(declarations[tag].inputs && { value: Schema.optional(Schema.Any) }),
      }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            h.output.children(h.props.value?.value ?? ""),
            renderSource(h, h.props.children ?? []),
          ),
        ),
    }),
  );

// A custom element that draws as it connects, and again when asked.
/** @type {PromiseWithResolvers<void>[]} */
const drawings = [];
class Slow extends HTMLElement {
  connectedCallback() {
    this.draw();
  }
  draw() {
    const drawing = Promise.withResolvers();
    drawings.push(drawing);
    this.dispatchEvent(new PendingTaskEvent(drawing.promise));
    return drawing;
  }
}
customElements.define("x-slow", Slow);

let taken = 0;
/** @param {Record<string, unknown>} values */
const deliver = (values) => {
  const version = `v${++taken}`;
  acceptData(
    {
      version,
      sources: Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
          name,
          { contract: "json/v1", revision: version, value },
        ]),
      ),
    },
    taken,
  );
  return notifyDataSubscribers();
};

/** @param {string} html @param {any} [options] */
const parse = (html, options = {}) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return walkSource(template.content, {
    keyOf: (element) => element.id || freshKey(),
    ...options,
  });
};
/** @param {string} html */
const mount = (html) => {
  const host = document.createElement("main");
  document.body.append(host);
  const tree = mountTree(host, parse(html));
  return {
    host,
    /** @param {string} next */
    revise: (next) => tree.revise(parse(next)),
    close: () => {
      tree.close();
      host.remove();
    },
  };
};
/** The errors the page hears of while `run` runs, by the element each names.
 *  @param {(told: string[]) => Promise<void>} run */
const hearing = async (run) => {
  /** @type {string[]} */
  const told = [];
  const hear = (/** @type {any} */ event) => {
    event.stopImmediatePropagation();
    event.preventDefault();
    told.push(`${event.composedPath()[0].localName}: ${event.message}`);
  };
  window.addEventListener("error", hear, true);
  try {
    await run(told);
  } finally {
    window.removeEventListener("error", hear, true);
  }
};

test("a custom element's drawing begun as it first connects, nested in widgets with no id, holds the page", async () => {
  drawings.length = 0;
  await deliver({ feed: "one" });
  const { host, close } = mount(
    `<lf-bound source="feed"><lf-plain><div><x-slow></x-slow></div></lf-plain></lf-bound>`,
  );
  try {
    assert.equal(drawings.length, 1);
    assert.equal(applicationPresented(), false);
    assert.equal(renderingState().preparationsSettled, false);
    // The loading view's drawing gives way to the one the widget places.
    await settled();
    assert.equal(host.querySelectorAll("x-slow").length, 1);
    const delivered = deliver({ feed: "two" });
    await settled();
    assert.equal(host.querySelector("output")?.textContent, "two");
    assert.equal(applicationPresented(), false);
    for (const drawing of drawings) drawing.resolve();
    await delivered;
  } finally {
    close();
  }
});

test("a custom element in a widget that reads no data holds that widget's drawing and no other", async () => {
  drawings.length = 0;
  const { close } = mount(
    `<lf-bound id="reader" source="feed"></lf-bound>` +
      `<lf-plain id="holder"><div><x-slow></x-slow></div></lf-plain>`,
  );
  try {
    await settled();
    assert.equal(applicationRegionsPresented(["widget:holder:render"]), false);
    assert.equal(applicationRegionsPresented(["widget:reader:render"]), true);
    for (const drawing of drawings) drawing.resolve();
    await whenApplicationPresented();
  } finally {
    close();
  }
});

test("each drawing of one message holds its own custom element's work", async () => {
  drawings.length = 0;
  const nodes = parse(
    `<lf-bound id="shown-twice" source="feed"><x-slow></x-slow></lf-bound>`,
    { scope: { kind: "message", thread: "t1", message: "m1" } },
  );
  const copies = createStateAtom(2);
  const Copies = Html.component({
    name: "Copies",
    model: Schema.Null,
    message: Schema.Never,
    reads: { copies: UiAtom.share(copies.atom, { name: "Copies.count" }) },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.children(
        Array.from({ length: h.reads.copies }, (_, copy) =>
          DrawingScope(h, {
            key: `copy-${copy}`,
            view: () => h.section.children(drawNodes(h, nodes)),
          }),
        ),
      ),
  });
  const host = document.createElement("main");
  document.body.append(host);
  const scope = Scope.makeUnsafe();
  Effect.runSync(
    mountRoot(Component.provide(Copies, widgetHostLayer), {}, host, {
      key: "copies",
    }).pipe(Effect.provideContext(documentContextFor(document)), Scope.provide(scope)),
  );
  try {
    await settled();
    const [first, second] = /** @type {Slow[]} */ ([
      ...host.querySelectorAll("x-slow"),
    ]);
    for (const drawing of drawings) drawing.resolve();
    await whenApplicationPresented();
    const mine = first.draw();
    const other = second.draw();
    const delivered = deliver({ feed: "to both" });
    mine.resolve();
    await settled();
    assert.equal(applicationRegionsPresented(["widget:shown-twice:render"]), false);
    // The drawing that goes gives up its own work, and the page waits for no more.
    copies.set(1);
    await delivered;
    assert.equal(applicationRegionsPresented(["widget:shown-twice:render"]), true);
    other.resolve();
  } finally {
    void Effect.runFork(Scope.close(scope, Exit.void));
    host.remove();
  }
});

test("a custom element's failed drawing shows in the element until its next, and the widget around it stays drawn", async () => {
  drawings.length = 0;
  // A view that draws the element and its children, and goes on changing them.
  const label = createStateAtom("first");
  const rows = createStateAtom(1);
  defineTestWidget(
    "lf-wraps",
    Html.component({
      name: "Wraps",
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
      reads: {
        label: UiAtom.share(label.atom, { name: "Wraps.label" }),
        rows: UiAtom.share(rows.atom, { name: "Wraps.rows" }),
      },
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            h.div.children(
              h
                .el("x-slow")
                .children(
                  Array.from({ length: h.reads.rows }, (_, row) =>
                    h.p.key(`row-${row}`).children(`${h.reads.label} ${row}`),
                  ),
                ),
            ),
          ),
        ),
    }),
  );
  adoptRegistry({
    ...declarations,
    "lf-wraps": {},
    $modules: {
      "lf-plain": "widgets/lf-plain.js",
      "lf-bound": "widgets/lf-bound.js",
      "lf-wraps": "widgets/lf-wraps.js",
    },
  });
  await hearing(async (told) => {
    const { host, close } = mount(`<lf-wraps id="wraps"></lf-wraps>`);
    try {
      await settled();
      const widget = host.querySelector("lf-wraps");
      const element = /** @type {Slow} */ (host.querySelector("x-slow"));
      const shown = () =>
        [...element.children].map((child) =>
          child.classList.contains("lf-error")
            ? `${child.querySelector(".lf-error-head")?.textContent}: ${child.querySelector(".lf-error-reason")?.textContent}`
            : child.textContent,
        );
      const failure = "<x-slow> failed: no canvas";
      drawings.at(-1)?.reject(new Error("no canvas"));
      await whenApplicationPresented();
      await settled();
      assert.deepEqual(shown(), ["first 0", failure]);
      assert.deepEqual(told, ["x-slow: no canvas"]);
      assert.equal(widget?.hasAttribute("data-lf-rendered"), true);
      assert.equal(widget?.hasAttribute("data-lf-failed"), false);

      // The view goes on drawing its own children around the box.
      label.set("second");
      rows.set(3);
      await settled();
      assert.deepEqual(
        shown().filter((words) => words !== failure),
        ["second 0", "second 1", "second 2"],
      );
      assert.equal(shown().filter((words) => words === failure).length, 1);
      rows.set(1);
      await settled();
      assert.deepEqual(shown(), ["second 0", failure]);

      const next = element.draw();
      assert.deepEqual(shown(), ["second 0"]);
      next.reject(new Error("no canvas"));
      await settled();
      assert.deepEqual(shown(), ["second 0", failure]);
      assert.equal(told.length, 2);
      assert.equal(host.querySelectorAll(".lf-error").length, 1);
    } finally {
      close();
    }
  });
});

test("a revision around an authored custom element leaves its one failure standing", async () => {
  drawings.length = 0;
  const page = (/** @type {string} */ words) =>
    `<section id="around"><p id="words">${words}</p>` +
    `<x-slow id="authored"><b>Its own</b></x-slow></section>`;
  await hearing(async (told) => {
    const { host, revise, close } = mount(page("before"));
    try {
      await settled();
      drawings[0]?.reject(new Error("no canvas"));
      await settled();
      revise(page("after"));
      await settled();
      assert.equal(host.querySelector("#words")?.textContent, "after");
      assert.equal(host.querySelector("#authored > b")?.textContent, "Its own");
      assert.equal(
        host.querySelector("#authored > .lf-error .lf-error-head")?.textContent,
        "<x-slow> failed",
      );
      assert.equal(
        host.querySelector("#authored > .lf-error .lf-error-reason")?.textContent,
        "no canvas",
      );
      assert.deepEqual(told, ["x-slow: no canvas"]);
    } finally {
      close();
    }
  });
});

test("a custom element's drawing that fails after a newer one began leaves the newer standing", async () => {
  drawings.length = 0;
  await hearing(async (told) => {
    const { host, close } = mount(`<x-slow id="stale"></x-slow>`);
    try {
      await settled();
      const element = /** @type {Slow} */ (host.querySelector("x-slow"));
      const newer = element.draw();
      element.textContent = "newer";
      newer.resolve();
      drawings[0]?.reject(new Error("late"));
      await whenApplicationPresented();
      await settled();
      assert.equal(element.textContent, "newer");
      assert.deepEqual(told, ["x-slow: late"]);
    } finally {
      close();
    }
  });
});

test("a custom element that leaves the page gives its drawing up, and one it begins on its return holds the page again", async () => {
  drawings.length = 0;
  /** @type {string[]} */
  const phases = [];
  const stop = observePreparations((phase) => phases.push(phase));
  const { host, close } = mount(`<x-slow id="leaves"></x-slow>`);
  try {
    await settled();
    const element = /** @type {Element} */ (host.querySelector("x-slow"));
    const parent = /** @type {Element} */ (element.parentElement);
    // Landing in the turn the element leaves gives nothing to the page.
    drawings[0]?.resolve();
    element.remove();
    await settled();
    assert.deepEqual(phases, ["begin", "cancel"]);
    parent.append(element);
    assert.equal(applicationPresented(), false);
    drawings[1]?.resolve();
    await whenApplicationPresented();
    assert.deepEqual(phases, ["begin", "cancel", "begin", "settle"]);
  } finally {
    stop();
    close();
  }
});

test("a widget an ordinary element's failed work stands in is told of it with no box in the page", async () => {
  await hearing(async (told) => {
    const { host, close } = mount(`<lf-plain id="ordinary"><p>Words</p></lf-plain>`);
    try {
      await whenApplicationPresented();
      const words = /** @type {Element} */ (host.querySelector("p"));
      words.dispatchEvent(
        new PendingTaskEvent(Promise.reject(new Error("script failed"))),
      );
      await settled();
      assert.equal(words.textContent, "Words");
      assert.equal(host.querySelector(".lf-error"), null);
      assert.deepEqual(told, ["p: script failed"]);
    } finally {
      close();
    }
  });
});

test("failed preparation is reported while the widget's sibling work still holds the page", async () => {
  await hearing(async (told) => {
    const { host, close } = mount(
      `<lf-plain id="prep-sibling"><button>Go</button></lf-plain>`,
    );
    try {
      await whenApplicationPresented();
      const button = /** @type {Element} */ (host.querySelector("button"));
      const failing = Promise.withResolvers();
      const sibling = Promise.withResolvers();
      button.dispatchEvent(new PendingTaskEvent(failing.promise));
      button.dispatchEvent(new PendingTaskEvent(sibling.promise));
      assert.equal(renderingState().preparationsSettled, false);

      failing.reject(new Error("deliberate preparation failure"));
      await settled();
      assert.deepEqual(told, ["button: deliberate preparation failure"]);
      assert.equal(renderingState().preparationsSettled, false);
      assert.equal(applicationPresented(), false);

      sibling.resolve();
      await whenApplicationPresented();
      assert.equal(renderingState().preparationsSettled, true);
    } finally {
      close();
    }
  });
});

test("a thread widget's region presents once its own work settles, while a page widget still prepares", async () => {
  await hearing(async (told) => {
    const { host: pageHost, close: closePage } = mount(
      `<lf-plain id="page-still-busy"><button>Page</button></lf-plain>`,
    );
    const msgHost = document.createElement("section");
    document.body.append(msgHost);
    const msgTree = mountTree(
      msgHost,
      parse(
        `<lf-plain id="prepares"><button>Msg</button></lf-plain>` +
          `<lf-plain id="fails"><button>Fail</button></lf-plain>`,
        { scope: { kind: "message", thread: "t1", message: "m1" } },
      ),
    );
    try {
      await whenApplicationPresented();
      const pageWork = Promise.withResolvers();
      const msgWork = Promise.withResolvers();
      const failWork = Promise.withResolvers();
      pageHost
        .querySelector("#page-still-busy button")
        ?.dispatchEvent(new PendingTaskEvent(pageWork.promise));
      msgHost
        .querySelector("#prepares button")
        ?.dispatchEvent(new PendingTaskEvent(msgWork.promise));
      msgHost
        .querySelector("#fails button")
        ?.dispatchEvent(new PendingTaskEvent(failWork.promise));

      assert.equal(applicationRegionsPresented(["widget:prepares:render"]), false);
      assert.equal(applicationRegionsPresented(["widget:fails:render"]), false);
      assert.equal(applicationPresented(), false);

      msgWork.resolve();
      await whenApplicationRegionsPresented(["widget:prepares:render"]);
      assert.equal(applicationPresented(), false);
      assert.equal(
        applicationRegionsPresented(["widget:page-still-busy:render"]),
        false,
      );

      failWork.reject(new Error("thread descendant failure"));
      await whenApplicationRegionsPresented(["widget:fails:render"]);
      assert.deepEqual(told, ["button: thread descendant failure"]);
      assert.equal(applicationPresented(), false);

      pageWork.resolve();
      await whenApplicationPresented();
    } finally {
      msgTree.close();
      msgHost.remove();
      closePage();
    }
  });
});
