/* An Effect UI component on the single-tree Seat and widget runtime (runtime/leaf.js,
   runtime/host/widget-host.js): seated mounts, WidgetState and data
   updates, focus kept on keyed and bound rows across redraws, `RecordAction`, `Leaf`,
   `renderSource` / `data-lf-authored`, `withKeys`, `HtmlCommand`,
   `Tell`, `renderHost`, `declare()`, `Kept` tab storage, and
   `widgetProps.readonly`. */
import assert from "node:assert/strict";
import test from "node:test";
import { settled } from "./timing.mjs";
import {
  Atom,
  AtomRegistry,
  BrowserHost,
  Cause,
  Command,
  Component,
  Context,
  Effect,
  Fiber,
  Html,
  HtmlCommand,
  Layer,
  MessageLog,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { openLayer } from "./open-layer.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import {
  Draft,
  Focus,
  InputReading,
  Kept,
  Invoke,
  Leaf,
  RecordAction,
  Tell,
  declare,
  renderHost,
  renderSource,
  viewsOf,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { defineTestWidget, registerTestWidgetSource } from "./test-widgets.mjs";
import { leafServicesLayer } from "/runtime/host/leaf-services.js";
import { CommandDispatch, PageNavigation } from "/runtime/records/app-services.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { DocumentConfig } from "/runtime/state/context.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { keepRefusedWords, settleSent } from "/runtime/records/draft-delivery.js";
import { askWidget } from "/runtime/readings/widget-reveals.js";
import { reveal } from "/runtime/dom/widget-elements.js";
import { lazyWidgetFor } from "/runtime/records/widget-loader.js";
import { freshKey, walkSource } from "/runtime/readings/authored-tree.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  applicationPresented,
  applicationRegionsPresented,
  applicationState,
  readApplicationPresentation,
  whenApplicationPresented,
  whenApplicationRegionsPresented,
} from "/runtime/state/semantic-state.js";
import { observePreparations } from "/runtime/base/rendering.js";
import { visualParts } from "/runtime/state/visual-parts.js";
import { PAGE_OUTPUT_SCOPE, pageSourceAtom } from "/runtime/state/page-source.js";
import { readWidgetOutput } from "/runtime/state/widget-output.js";
import { errorsAtom } from "/runtime/transport/errors.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { contents, listenEvents } from "/runtime/lib/effect-helpers.js";
import { isAuthoredNode, drawnFrom, isWidgetTag } from "/runtime/base/ui-marks.js";
import { drawingWidget } from "/runtime/base/widget-roots.js";
import { onLocationChange } from "/runtime/dom/focus.js";
import {
  authored,
  pageText,
  quoteFrom,
  textNodesUnder,
} from "/runtime/readings/passages.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { askKey, KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { HintKeys, TooltipDismissal } from "/runtime/dom/tooltip-keys.js";
import { servedGestureCases, servedReading, servedState } from "../served.mjs";
import { valueDigest } from "/runtime/lib/digest.js";
import { readWidget } from "/runtime/check-api.js";
import { commandDispatchLayer } from "/runtime/records/pending/dispatch.js";
import { makeUndo } from "/runtime/records/undo.js";
import { Sending, Undo } from "/runtime/records/app-services.js";
import { readWork } from "/runtime/records/work/place.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import {
  stageWidgetDescriptors,
  widgetDescriptorFor,
} from "/runtime/records/widget-descriptors.js";
import { answering } from "./acts.mjs";
import { Options } from "../../packages/default/widgets/lf-options.js";
import "./first-answer.mjs";

const boot = useBoot();
const { mountTree } = boot;

let tags = 0;

// Accumulated registry and WidgetState store so multiple seated widgets coexist cleanly.
const registrySnapshot = {
  $layer: { identity: "effect-widget" },
  $modules: /** @type {Record<string, string>} */ ({}),
  $states: /** @type {Record<string, unknown>} */ ({}),
  "lf-sample": {},
};
const authoredWidgets = new Map();
const DECIDE_SPEC = { unit: "widget", record: { kind: "value" } };
/** @type {Array<{ event: any, widget: string, value: unknown }>} */
let stateEntries = [];
let stateTaken = 0;
let dataTaken = 0;
const dataSources = /** @type {Record<string, any>} */ ({});
let shareNames = 0;
const shared = (state, name = `atom-${++shareNames}`) =>
  UiAtom.share(state.atom, { name });

const snapshotRegistry = () => ({
  ...registrySnapshot,
  $layer: { ...registrySnapshot.$layer },
  $modules: { ...registrySnapshot.$modules },
  $states: { ...registrySnapshot.$states },
});

adoptRegistry(snapshotRegistry());
applicationState.identify(1);

function capturedDocument() {
  return {
    ...applicationState.peek().document,
    registry: snapshotRegistry(),
    authored: new Map(authoredWidgets),
    descriptors: new Map(),
  };
}

/** Register `tag` in Leaf's registry and define `component` for single-tree `Seat`, or
 *  serve `component` as the module's source where it is a string. */
function registerWidget(tag, component, { decl = {}, options = {} } = {}) {
  registrySnapshot.$modules[tag] = `widgets/${tag}.js`;
  registrySnapshot[tag] = decl;
  if (decl.verbs) {
    registrySnapshot.$states[tag] = Object.fromEntries(
      Object.keys(decl.verbs).map((verb) => [verb, {}]),
    );
  }
  adoptRegistry(snapshotRegistry());
  if (typeof component === "string") registerTestWidgetSource(tag, component);
  else defineTestWidget(tag, component, options);
  return tag;
}

/** Update `WidgetState` (`props.state.decide.value`, and the outcome of a decision) for
 *  one or more widget ids synchronously, on a page that asks `questions`. */
function pushWidgetState(updates, questions = []) {
  for (const [id, value] of Object.entries(updates)) {
    if (!authoredWidgets.has(id)) {
      authoredWidgets.set(id, {
        tag: "lf-widget",
        specs: new Map([["decide", DECIDE_SPEC]]),
        positions: {},
        state: { decide: { action: null, value: null, detail: {} } },
      });
    }
    const seq = stateEntries.length + 1;
    const event = {
      kind: "action",
      widget: id,
      verb: "decide",
      detail: { value, outcome: value },
      revision: 1,
      attempt: `effect-widget-${seq}`,
      id: `ew-${seq}`,
      seq,
    };
    stateEntries = [...stateEntries, { event, widget: id, value }];
  }
  const events = stateEntries.map((entry) => entry.event);
  const latestByWidget = new Map();
  for (const entry of stateEntries) latestByWidget.set(entry.widget, entry.event.id);
  applicationState.adopt(
    servedState({
      taken: ++stateTaken,
      events,
      browser: {
        basis: { through_seq: events.length },
        views: {
          1: {
            basis: { through_seq: events.length },
            undo: [],
            questions,
            document: {
              projection: {
                entries: stateEntries.map(({ event, widget, value }) => ({
                  event,
                  coordinate: [widget, widget, "decide"],
                  spec: DECIDE_SPEC,
                  scope: "page",
                  value,
                  invalidated: [],
                  rank: null,
                  in_force: latestByWidget.get(widget) === event.id,
                })),
              },
            },
          },
        },
      },
    }),
    capturedDocument(),
  );
}

/** Deliver updated page data for `sources` and notify `Seat` data subscribers. */
function pushData(sources, contract = "json/v1") {
  dataTaken += 1;
  for (const [name, value] of Object.entries(sources)) {
    dataSources[name] = { contract, revision: valueDigest(value), value };
  }
  acceptData({ version: `v${dataTaken}`, sources: { ...dataSources } }, dataTaken);
  return notifyDataSubscribers();
}

/** Walk `html` into `SourceNode[]`, keying elements by `id` when present, and mount in a host div. */
function mountMarkup(html, { onError, keys = false, layer } = {}) {
  const host = document.createElement("div");
  if (onError) host.addEventListener("error", onError);
  document.body.append(host);
  const walk = (markup) => {
    const t = document.createElement("template");
    t.innerHTML = markup;
    return walkSource(t.content, { keyOf: (el) => el.id || freshKey() });
  };
  const tree = mountTree(host, walk(html), { keys, layer });
  return {
    host,
    revise: (nextHtml) => tree.revise(walk(nextHtml)),
    close: () => {
      if (onError) host.removeEventListener("error", onError);
      tree.close();
      host.remove();
    },
  };
}

const Message = UiSchema.TaggedEnum({ ClickedShip: {} });

// A widget that shows its `state.decide.value`, renders
// authored children inside `[data-lf-authored]`, and records "ship" when its button is pressed.
const Verdict = Html.component({
  name: "Verdict",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    ClickedShip: ($) =>
      $.run(
        RecordAction.make({
          verb: "decide",
          detail: { value: "ship" },
          summary: "Chose Ship",
        }),
      ),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.output.children(
            String(/** @type {any} */ (h.props.state)?.decide?.value ?? "none"),
          ),
          h.button.on("click", Message.ClickedShip()).children("Ship"),
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(renderSource(h, h.props.children ?? [])),
        ),
      ),
    ),
});

const shown = (/** @type {Element | null} */ el) =>
  el?.querySelector("output")?.textContent;

/** Makes `el` a visual whose parts are the outputs it draws, named by their words, and
 *  returns a reader of them as Leaf reads them (state/visual-parts.js). */
function outputParts(/** @type {HTMLElement} */ el) {
  el.lfParts = {
    read: () =>
      [...el.querySelectorAll("output")].map((output) => ({
        id: `output:${output.textContent}`,
        element: output,
        label: output.textContent || "empty",
      })),
  };
  return () => visualParts(el).map((part) => part.id);
}

test("a seated widget draws with data-lf-rendered, updates on WidgetState by whenApplicationPresented, and reads its visual parts as drawn", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict, {
    decl: {
      verbs: { decide: DECIDE_SPEC },
      visual: { prefixes: ["output:"] },
    },
  });
  const id = `verdict-${tags}`;
  const other = `verdict-other-${tags}`;
  const mountedTree = mountMarkup(
    `<${tag} id="${id}"></${tag}><${tag} id="${other}"></${tag}>`,
  );
  try {
    await whenApplicationPresented();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
    assert.equal(shown(el), "none");
    const parts = outputParts(el);
    assert.deepEqual(parts(), ["output:none"]);

    // The widget whose state moved owes the page its draw from the publication on; the
    // one whose reading the publication left alone owes nothing.
    pushWidgetState({ [id]: "hold" });
    assert.equal(applicationRegionsPresented([`widget:${id}:render`]), false);
    assert.equal(applicationRegionsPresented([`widget:${other}:render`]), true);
    await whenApplicationPresented();
    assert.equal(shown(el), "hold");
    assert.deepEqual(parts(), ["output:hold"]);
  } finally {
    mountedTree.close();
  }
});

// An undo refused in the step that published it moves the widget's reading and puts an
// equal one back before anything draws, so Effect UI draws the widget nothing new.
test("a widget whose reading comes back to what it shows before it draws owes the page nothing", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict, {
    decl: { verbs: { decide: DECIDE_SPEC } },
  });
  const id = `verdict-${tags}`;
  pushWidgetState({ [id]: "hold" });
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    const undoes = stateEntries.at(-1)?.event.id;
    applicationState.enqueue({ kind: "undo", undoes, attempt: "refused-undo" }, "now");
    assert.equal(applicationRegionsPresented([`widget:${id}:render`]), false);
    applicationState.refuse("refused-undo");
    await settled();
    assert.deepEqual(readApplicationPresentation().pending, []);
    assert.equal(shown(mountedTree.host.querySelector(tag)), "hold");
  } finally {
    mountedTree.close();
  }
});

test("a RecordAction Command calls recordWidgetAction with scoped widget identity in the protocol's shape", async () => {
  /** @type {Array<{ identity: unknown, detail: unknown }>} */
  const actions = [];
  const layer = Layer.succeed(
    CommandDispatch,
    /** @type {any} */ ({
      recordWidgetAction: (identity, detail) => {
        actions.push({ identity, detail });
        return Promise.resolve({ id: "e1" });
      },
    }),
  );
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const id = `act-${tags}`;
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`, { layer });
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    // A Command starts in the task that handled the click, so Leaf records the gesture
    // before the browser's next frame.
    await Promise.resolve();
    assert.equal(actions.length, 1);
    assert.deepEqual(actions[0].identity, {
      id,
      tag,
      scope: { kind: "page" },
      key: id,
    });
    assert.deepEqual(actions[0].detail, {
      verb: "decide",
      detail: { value: "ship" },
      summary: "Chose Ship",
    });
  } finally {
    mountedTree.close();
  }
});

test("a press inside a nested widget records one action from the widget that drew the button", async () => {
  /** @type {unknown[]} */
  const senders = [];
  const layer = Layer.succeed(
    CommandDispatch,
    /** @type {any} */ ({
      recordWidgetAction: (identity) => {
        senders.push(identity);
        return Promise.resolve({ id: "e1" });
      },
    }),
  );
  const outerTag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const innerTag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const outerId = `outer-${tags}`;
  const innerId = `inner-${tags}`;
  const mountedTree = mountMarkup(
    `<${outerTag} id="${outerId}"><${innerTag} id="${innerId}"></${innerTag}></${outerTag}>`,
    { layer },
  );
  try {
    await whenApplicationPresented();
    const outer = mountedTree.host.querySelector(outerTag);
    const inner = mountedTree.host.querySelector(innerTag);
    const innerBtn = /** @type {HTMLButtonElement} */ (inner.querySelector("button"));
    const outerBtn = [...outer.querySelectorAll("button")].find(
      (btn) => !inner.contains(btn),
    );
    innerBtn.click();
    await Promise.resolve();
    /** @type {HTMLButtonElement} */ (outerBtn).click();
    await Promise.resolve();
    assert.deepEqual(senders, [
      { id: innerId, tag: innerTag, scope: { kind: "page" }, key: innerId },
      { id: outerId, tag: outerTag, scope: { kind: "page" }, key: outerId },
    ]);
  } finally {
    mountedTree.close();
  }
});

const HeldMessage = UiSchema.TaggedEnum({
  Bumped: {},
  SetCount: { count: Schema.Number },
});

// A producer widget whose outputs are the decision `props.state.decide` and the number
// its Model holds. A state marked `swapped` draws a different sibling tag to verify DOM
// churn with unchanged outputs publishes no new output object.
const Held = Html.component({
  name: "Held",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ at: Schema.Number }),
  message: HeldMessage,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: ({ at }, props) => ({
        outputs: {
          decision: /** @type {any} */ (props.state)?.decide?.value ?? null,
          count: at,
        },
      }),
    },
  },
}).make({
  init: () => ({ at: 0 }),
  update: {
    Bumped: ($) => $.evolve({ at: $.model.at + 1 }),
    SetCount: ($, { count }) => $.evolve({ at: count }),
  },
  view: (h, model) => {
    const state = /** @type {any} */ (h.props.state)?.decide?.value;
    return renderHost(h, (root) =>
      root.children(
        h.div.children(
          (state?.swapped ? h.b : h.span).attr("hidden", ""),
          h.button.class("bump").on("click", HeldMessage.Bumped()).children("Bump"),
          h.output.children(`${state?.value ?? "none"}@${model.at}`),
        ),
      ),
    );
  },
});

test("Leaf publishes outputs on mount, updates on prop or Model changes, and releases on unmount", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Held, {
    decl: {
      verbs: { decide: DECIDE_SPEC },
      outputs: {
        decision: { contract: "decision/v1" },
        count: { contract: "count/v1" },
      },
    },
  });
  const id = `held-${tags}`;
  /** @type {Array<unknown>} */
  const seen = [];
  const sub = documentRuntime.registry.subscribe(
    Atom.make((get) => readWidgetOutput(get, PAGE_OUTPUT_SCOPE, id)),
    (published) => seen.push(published?.outputs ?? null),
    { immediate: true },
  );
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    assert.deepEqual(seen.at(-1), { decision: null, count: 0 });

    pushWidgetState({ [id]: { value: "ship" } });
    await whenApplicationPresented();
    await settled();
    assert.deepEqual(seen.at(-1), { decision: { value: "ship" }, count: 0 });

    /** @type {HTMLButtonElement} */ (mountedTree.host.querySelector(".bump")).click();
    await settled();
    assert.deepEqual(seen.at(-1), { decision: { value: "ship" }, count: 1 });

    mountedTree.close();
    await settled();
    assert.equal(seen.at(-1), null);
  } finally {
    sub();
    mountedTree.close();
  }
});

test("Leaf deduplicates equal outputs across redraws, preserves object identity, and coalesces one task's updates", async () => {
  const big = "x".repeat(20_000);
  const tag = registerWidget(`lf-effect-${++tags}`, Held, {
    decl: {
      verbs: { decide: DECIDE_SPEC },
      outputs: {
        decision: { contract: "decision/v1" },
        count: { contract: "count/v1" },
      },
    },
  });
  const id = `dedup-${tags}`;
  /** @type {Array<any>} */
  const published = [];
  const sub = documentRuntime.registry.subscribe(
    Atom.make((get) => readWidgetOutput(get, PAGE_OUTPUT_SCOPE, id)),
    (value) => {
      if (value) published.push(value.outputs);
    },
    { immediate: true },
  );
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    published.length = 0;

    // Multiple state and click updates in one task coalesce to one published output.
    pushWidgetState({ [id]: { text: big } });
    const bump = /** @type {HTMLButtonElement} */ (
      mountedTree.host.querySelector(".bump")
    );
    bump.click();
    bump.click();
    await whenApplicationPresented();
    await settled();
    assert.equal(published.length, 1);
    assert.deepEqual(published[0], { decision: { text: big }, count: 2 });
    const heldDecision = published[0].decision;

    // A fresh wrapper around the same large string shares identity and publishes nothing new.
    pushWidgetState({ [id]: { text: big } });
    await whenApplicationPresented();
    await settled();
    assert.equal(published.length, 1);
    assert.equal(
      readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id)?.outputs.decision,
      heldDecision,
    );

    // DOM churn (`swapped: true`) with an unchanged output object publishes once for the
    // new `swapped` field only, and a repeat with the same fields publishes nothing.
    pushWidgetState({ [id]: { text: big, swapped: true } });
    await whenApplicationPresented();
    await settled();
    const afterSwap = published.length;
    pushWidgetState({ [id]: { text: big, swapped: true } });
    await whenApplicationPresented();
    await settled();
    assert.equal(published.length, afterSwap);
  } finally {
    sub();
    mountedTree.close();
  }
});

const BumpMessage = UiSchema.TaggedEnum({ Bumped: {} });
const Paint = Mount.make("Paint", { args: {} }, (/** @type {Element} */ node) =>
  Effect.sync(() => {
    node.toggleAttribute("data-painted", true);
    return Component.noop;
  }),
);
const Bump = Mount.makeStream("Bump", { args: {} }, () =>
  Stream.make(BumpMessage.Bumped()),
);
const Bumped = Html.component({
  name: "Bumped",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ n: Schema.Number }),
  message: BumpMessage,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: ({ n }) => ({ outputs: { n } }),
    },
  },
}).make({
  init: () => ({ n: 0 }),
  update: { Bumped: ($) => $.evolve({ n: $.model.n + 1 }) },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .onMount(Paint({}))
          .children(h.span.onMount(Bump({})), h.output.children(String(model.n))),
      ),
    ),
});

test("a producer a decision took off the page publishes nothing until the decision is taken back", async () => {
  // A holder that lays its slots out in a box of its own.
  const Holder = Html.component({
    name: "Holder",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      leaf: {
        provider: Leaf,
        optional: true,
        report: () => ({ outputs: { decision: "held" } }),
      },
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(h.div.children(renderSource(h, h.props.children ?? []))),
      ),
  });
  const decides = { verbs: { decide: DECIDE_SPEC } };
  const outputs = { decision: { contract: "decision/v1" } };
  const holder = registerWidget("lf-suggestion", Holder, {
    decl: { ...decides, outputs },
  });
  const producer = registerWidget(`lf-effect-${++tags}`, Holder, { decl: { outputs } });
  Object.assign(registrySnapshot, { "lf-old": {}, "lf-new": {} });
  adoptRegistry(snapshotRegistry());
  const [change, kept, offered, alone] = ["change", "kept", "offered", "alone"].map(
    (name) => `${name}-${tags}`,
  );
  const template = document.createElement("template");
  template.innerHTML =
    `<${holder} id="${change}">` +
    `<lf-old><${producer} id="${kept}"></${producer}></lf-old>` +
    `<lf-new><p><${producer} id="${offered}"></${producer}></p></lf-new></${holder}>` +
    `<${holder} id="${alone}"> <lf-new>Only this.</lf-new> </${holder}>`;
  const nodes = walkSource(template.content);
  const host = document.createElement("div");
  document.body.append(host);
  const source = documentRuntime.registry.get(pageSourceAtom);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(host, nodes);
  const publishing = () =>
    [change, kept, offered, alone].filter((id) =>
      readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id),
    );
  try {
    await whenApplicationPresented();
    await settled();
    assert.deepEqual(publishing(), [change, kept, offered, alone]);

    pushWidgetState({ [change]: "accept" });
    assert.deepEqual(publishing(), [change, offered, alone]);
    pushWidgetState({ [change]: "reject", [alone]: "accept" });
    assert.deepEqual(publishing(), [change, kept, alone]);
    // A decision that leaves its own widget nothing takes the widget off the page too.
    pushWidgetState({ [alone]: "reject" });
    assert.deepEqual(publishing(), [change, kept]);

    pushWidgetState({ [change]: "undecided", [alone]: "undecided" });
    assert.deepEqual(publishing(), [change, kept, offered, alone]);
  } finally {
    tree.close();
    host.remove();
    documentRuntime.registry.set(pageSourceAtom, source);
    adoptRegistry(snapshotRegistry());
  }
});

test("Leaf publishes updates triggered by a Mount on the first draw", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Bumped, {
    decl: { outputs: { n: { contract: "count/v1" } } },
  });
  const id = `bumped-${tags}`;
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(tag);
    assert.equal(shown(el), "1");
    assert.equal(readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id)?.outputs.n, 1);
  } finally {
    mountedTree.close();
  }
});

// A widget whose view throws, so its component fails as it mounts.
const Broken = Html.component({
  name: "Broken",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: () => {
    throw new Error("cannot draw");
  },
});

const FaultyMsg = UiSchema.TaggedEnum({ Crash: {} });
const FaultyUpdate = Html.component({
  name: "FaultyUpdate",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ ok: Schema.Boolean }),
  message: FaultyMsg,
}).make({
  init: () => ({ ok: true }),
  update: {
    Crash: () => {
      throw new Error("cannot take a negative");
    },
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.button.on("click", FaultyMsg.Crash()).children("Crash"),
          renderSource(h, h.props.children ?? []),
        ),
      ),
    ),
});

test("a widget whose view or update fails keeps its authored children beside .lf-error, stamps data-lf-failed, and settles readiness", async () => {
  const brokenTag = registerWidget(`lf-effect-${++tags}`, Broken);
  const errors = [];
  const onError = (/** @type {Event} */ event) => {
    errors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  const mountedTree = mountMarkup(
    `<${brokenTag} id="broken-${tags}">loose words<p>authored</p>` +
      `<p><a href="#evidence">Evidence</a> <textarea>notes</textarea></p>` +
      `<div class="box" contenteditable="true">box words</div>` +
      `<iframe name="review" srcdoc="<input>"></iframe><div class="shade">` +
      `<template shadowrootmode="open"><iframe srcdoc="<input>"></iframe></template>` +
      `</div></${brokenTag}>`,
  );
  mountedTree.host.addEventListener("error", onError);
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(brokenTag);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(el.hasAttribute("data-lf-rendered"), false);
    assert.equal(el.querySelector("p")?.textContent, "authored");
    assert.match(el.querySelector(".lf-error")?.textContent ?? "", /cannot draw/);
    // The authored words, link and field stay readable, usable and announced, and
    // nothing takes input the widget's recovery would replace: the field is disabled,
    // the author's editable box fixed, and the host and alert fixed where the page
    // around them is editable.
    assert.equal(el.querySelector("[inert]"), null);
    assert.equal(el.querySelector("a")?.getAttribute("href"), "#evidence");
    assert.equal(el.querySelector("textarea")?.hasAttribute("disabled"), true);
    assert.equal(el.querySelector(".box")?.getAttribute("contenteditable"), "false");
    assert.equal(el.getAttribute("contenteditable"), "false");
    assert.equal(
      el.querySelector(".lf-error")?.getAttribute("contenteditable"),
      "false",
    );
    // Each frame, in the authored words or a shadow root they declare, stands without
    // the document the recovery would reload, or a name a link could load one by.
    const frames = [
      el.querySelector("iframe"),
      el.querySelector(".shade")?.shadowRoot?.querySelector("iframe"),
    ];
    assert.deepEqual(
      frames.map(
        (frame) => frame && ["srcdoc", "name"].some((n) => frame.hasAttribute(n)),
      ),
      [false, false],
    );
  } finally {
    mountedTree.host.removeEventListener("error", onError);
    mountedTree.close();
  }

  // An update failure also shows authored children beside `.lf-error` and settles cleanly.
  const faultyTag = registerWidget(`lf-effect-${++tags}`, FaultyUpdate);
  const updateErrors = [];
  const onUpdateError = (/** @type {Event} */ event) => {
    updateErrors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  const mountedFaulty = mountMarkup(
    `<${faultyTag} id="faulty-${tags}"><p>kept</p></${faultyTag}>`,
  );
  mountedFaulty.host.addEventListener("error", onUpdateError);
  try {
    await whenApplicationPresented();
    // The failure view draws the widget's element anew in the widget's place.
    const el = () => mountedFaulty.host.querySelector(faultyTag);
    assert.equal(el().hasAttribute("data-lf-rendered"), true);
    /** @type {HTMLButtonElement} */ (el().querySelector("button")).click();
    await whenApplicationPresented();
    await settled();
    assert.equal(el().hasAttribute("data-lf-failed"), true);
    assert.equal(el().querySelector("p")?.textContent, "kept");
    assert.match(
      el().querySelector(".lf-error")?.textContent ?? "",
      /cannot take a negative/,
    );
    assert.match(String(updateErrors[0]), /cannot take a negative/);
  } finally {
    mountedFaulty.host.removeEventListener("error", onUpdateError);
    mountedFaulty.close();
  }
});

test("a widget whose module fails to load stays failed, reported once, and leaves the page presented as its reading changes", async () => {
  // It declares a verb, so its reading holds its state and a state arriving changes it.
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    'throw new Error("module failed to load");',
    { decl: { verbs: { decide: DECIDE_SPEC } } },
  );
  const id = `unloadable-${tags}`;
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${id}"><p>authored</p></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error);
      event.stopPropagation();
    },
  });
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(tag);
    assert.equal(el.hasAttribute("data-lf-failed"), true);

    // A new reading lets a failed draw try again, but a module that failed to load stays
    // failed, so the seat keeps its failure and holds none of the page's presentation.
    pushWidgetState({ [id]: "ship" });
    await settled();
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.deepEqual(readApplicationPresentation().pending, []);
    assert.equal(el.querySelector("p")?.textContent, "authored");
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /module failed to load/);
  } finally {
    mountedTree.close();
  }
});

// A widget whose shared `reads` atom throws as it is first read.
const BrokenReading = Html.component({
  name: "BrokenReading",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: {
    facts: UiAtom.share(
      Atom.make(() => {
        throw new Error("cannot read facts");
      }),
      { name: "broken-reading" },
    ),
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(String(h.reads.facts), renderSource(h, h.props.children ?? [])),
      ),
    ),
});

test("a widget whose reads atom throws on mount fails alone beside .lf-error and reports the failure", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, BrokenReading);
  const errors = [];
  const onError = (/** @type {Event} */ event) => {
    errors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  const mountedTree = mountMarkup(
    `<${tag} id="reading-${tags}"><p>authored</p></${tag}>`,
    { onError },
  );
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(tag);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(el.querySelector("p")?.textContent, "authored");
    assert.match(el.querySelector(".lf-error")?.textContent ?? "", /cannot read facts/);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /cannot read facts/);
  } finally {
    mountedTree.close();
  }
});

test("a Mount that moves an atom a widget reads during first draw updates the one standing widget cleanly", async () => {
  const note = createStateAtom("first");
  let mountedCount = 0;
  const Notify = Mount.make("NotifyInput", {}, () =>
    Effect.sync(() => {
      mountedCount += 1;
      if (note.peek() === "first") note.set("from-mount");
      return Component.noop;
    }),
  );
  const Reentrant = Html.component({
    name: "Reentrant",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
    reads: { note: shared(note, "reentrant-note") },
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.onMount(Notify()).children(h.span.class("note").children(h.reads.note)),
        ),
      ),
  });
  const tag = registerWidget(`lf-effect-${++tags}`, Reentrant);
  const mountedTree = mountMarkup(`<${tag} id="reent-${tags}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(tag);
    assert.equal(mountedCount, 1);
    assert.equal(el.querySelectorAll(".note").length, 1);
    assert.equal(el.querySelector(".note")?.textContent, "from-mount");
    note.set("after");
    await settled();
    assert.equal(el.querySelector(".note")?.textContent, "after");
  } finally {
    mountedTree.close();
  }
});

test("a widget whose module is still loading shows its authored words inert, and draws them live once it loads", async () => {
  const held = Promise.withResolvers();
  globalThis[Symbol.for("leaf.test.heldVerdict")] = { held: held.promise, Verdict };
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    `const { held, Verdict } = globalThis[Symbol.for("leaf.test.heldVerdict")];
     await held;
     export default Verdict;`,
  );
  // An authored tab stop and loose words, as a deck gives the card it shows and as an
  // editable page around the widget would let the user type into.
  const mountedTree = mountMarkup(
    `<${tag} id="loading-${tags}" tabindex="-1">loose words<p>authored</p></${tag}>`,
  );
  const widget = () => mountedTree.host.querySelector(tag);
  try {
    await settled();
    assert.equal(widget().hasAttribute("inert"), true);
    assert.equal(widget().getAttribute("aria-busy"), "true");
    assert.equal(widget().hasAttribute("data-lf-rendered"), false);
    assert.match(widget().textContent ?? "", /loose words/);
    assert.equal(widget().querySelector("p")?.textContent, "authored");

    held.resolve(undefined);
    await whenApplicationPresented();
    await settled();
    assert.equal(widget().hasAttribute("inert"), false);
    assert.equal(widget().hasAttribute("aria-busy"), false);
    assert.equal(widget().hasAttribute("data-lf-rendered"), true);
    assert.equal(widget().querySelector("p")?.textContent, "authored");
  } finally {
    mountedTree.close();
    delete globalThis[Symbol.for("leaf.test.heldVerdict")];
  }
});

// The passage walk and the page's Source facts meet at the association of each drawn
// element with the Source it was drawn from (base/ui-marks.js, `drawnFrom`).
test("each drawn element names the Source it was drawn from: a plain element, a widget's tag while its code loads, once drawn and once failed, and each drawing of a repeated Source", async () => {
  const held = Promise.withResolvers();
  globalThis[Symbol.for("leaf.test.heldSource")] = { held: held.promise, Verdict };
  const loading = registerWidget(
    `lf-effect-${++tags}`,
    `const { held, Verdict } = globalThis[Symbol.for("leaf.test.heldSource")];
     await held;
     export default Verdict;`,
  );
  const failing = registerWidget(
    `lf-effect-${++tags}`,
    'throw new Error("module failed to load");',
  );
  const template = document.createElement("template");
  template.innerHTML =
    `<section id="plain-${tags}"><p>authored <em>words</em></p></section>` +
    `<${loading} id="loading-${tags}"><p>held</p></${loading}>` +
    `<${failing} id="failing-${tags}"><p>broken</p></${failing}>`;
  const nodes = walkSource(template.content, { keyOf: (el) => el.id || freshKey() });
  const [section, widget, broken] = nodes;
  // The same Source drawn twice, as a message is in its card and in the panel.
  const drawings = [document.createElement("div"), document.createElement("div")];
  const quiet = (/** @type {Event} */ event) => event.stopPropagation();
  const trees = drawings.map((host) => {
    host.addEventListener("error", quiet);
    document.body.append(host);
    return mountTree(host, nodes);
  });
  const at = (/** @type {Element} */ host, /** @type {string} */ selector) =>
    /** @type {Element} */ (host.querySelector(selector));
  try {
    await settled();
    for (const host of drawings) {
      const plain = at(host, `#plain-${tags}`);
      assert.equal(drawnFrom(plain), section);
      assert.equal(isWidgetTag(plain), false);
      assert.equal(drawnFrom(at(plain, "em")), section.children[0].children[1]);
      // Words are drawn from no element of their own.
      assert.equal(drawnFrom(at(plain, "p").firstChild), null);
      const tag = at(host, loading);
      assert.equal(tag.hasAttribute("inert"), true);
      assert.equal(drawnFrom(tag), widget);
      assert.equal(isWidgetTag(tag), true);
      const failed = at(host, `${failing}[data-lf-failed]`);
      assert.equal(drawnFrom(failed), broken);
      assert.equal(isWidgetTag(failed), true);
    }
    assert.notEqual(
      at(drawings[0], `#plain-${tags}`),
      at(drawings[1], `#plain-${tags}`),
    );

    held.resolve(undefined);
    await whenApplicationPresented();
    await settled();
    for (const host of drawings) {
      const tag = at(host, `${loading}[data-lf-rendered]`);
      assert.equal(drawnFrom(tag), widget);
      assert.equal(isWidgetTag(tag), true);
      // What the widget's view draws comes from no Source of the page's.
      assert.equal(drawnFrom(at(tag, "output")), null);
    }
  } finally {
    for (const tree of trees) tree.close();
    for (const host of drawings) {
      host.removeEventListener("error", quiet);
      host.remove();
    }
    delete globalThis[Symbol.for("leaf.test.heldSource")];
  }
});

// A revision associates each element it draws with the new Source in the commit that
// draws it: the `<tag>` of a widget with no id, which the revision keeps; a widget nested
// in another's authored children, which belongs to the widget around it; and a row the
// revision moves to another parent, where it now stands.
test("a revision associates what it draws with the new Source: a widget with no id, a nested widget, and a row that changes parent", async () => {
  const outer = registerWidget(`lf-effect-${++tags}`, Verdict);
  const inner = registerWidget(`lf-effect-${++tags}`, Verdict);
  // Keys as a revision keeps them (records/source-revision.js), here by a `data-k`.
  const walk = (/** @type {string} */ words, /** @type {string} */ list) => {
    const template = document.createElement("template");
    template.innerHTML =
      `<${outer} data-k="outer"><p data-k="p">${words}</p>` +
      `<${inner} data-k="inner"><span data-k="span">${words}</span></${inner}></${outer}>` +
      `<ul data-k="a">${list === "a" ? '<li data-k="row">row</li>' : ""}</ul>` +
      `<ul data-k="b">${list === "b" ? '<li data-k="row">row</li>' : ""}</ul>`;
    return walkSource(template.content, {
      keyOf: (el) => el.getAttribute("data-k") ?? freshKey(),
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const first = walk("first", "a");
  const tree = mountTree(host, first);
  /** @param {readonly any[]} nodes @param {...number} path */
  const sourceAt = (nodes, ...path) =>
    path.reduce((at, index) => at.children[index], { children: nodes });
  try {
    await whenApplicationPresented();
    await settled();
    const outerTag = /** @type {Element} */ (host.querySelector(outer));
    const innerTag = /** @type {Element} */ (host.querySelector(inner));
    assert.equal(drawnFrom(outerTag), first[0]);
    assert.equal(isWidgetTag(innerTag), true);
    assert.equal(drawingWidget(innerTag), outerTag);
    assert.equal(
      drawingWidget(/** @type {Element} */ (innerTag.querySelector("span[data-k]"))),
      innerTag,
    );

    const next = walk("second", "b");
    tree.revise(next);
    await whenApplicationPresented();
    await settled();
    assert.equal(host.querySelector(outer), outerTag, "the revision keeps the widget");
    assert.equal(drawnFrom(outerTag), next[0]);
    assert.equal(isWidgetTag(outerTag), true);
    assert.equal(host.querySelector(inner), innerTag);
    assert.equal(drawnFrom(innerTag), sourceAt(next, 0, 1));
    assert.equal(drawingWidget(innerTag), outerTag);
    const span = /** @type {Element} */ (innerTag.querySelector("span[data-k]"));
    assert.equal(span.textContent, "second");
    assert.equal(drawnFrom(span), sourceAt(next, 0, 1, 0));
    const row = /** @type {Element} */ (host.querySelector('ul[data-k="b"] li'));
    assert.equal(drawnFrom(row), sourceAt(next, 2, 0));
    assert.equal(host.querySelector('ul[data-k="a"] li'), null);
  } finally {
    tree.close();
    host.remove();
  }
});

// A producer whose `note` output is the value `produced.value` held when its button was
// last pressed, and a consumer of `note` from the widget its `for` names.
const produced = { value: /** @type {unknown} */ ("first") };
const Produce = UiSchema.TaggedEnum({ Apply: {} });
const NoteProducer = Html.component({
  name: "NoteProducer",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ val: Schema.Unknown }),
  message: Produce,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (model) => ({ outputs: { note: model.val } }),
    },
  },
}).make({
  init: () => ({ val: produced.value }),
  update: { Apply: () => ({ val: produced.value }) },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.button.class("set-prod").on("click", Produce.Apply()).children("producer"),
      ),
    ),
});
const PRODUCES_NOTE = { decl: { outputs: { note: { contract: "note/v1" } } } };
const READS_NOTE = {
  decl: {
    inputs: { note: { reference: "for", property: "note", contract: "note/v1" } },
  },
};
/** Have the producer `pid` in `host` publish `value`, and wait for what it reaches to
 *  draw. */
async function produce(
  /** @type {Element} */ host,
  /** @type {string} */ pid,
  /** @type {unknown} */ value,
) {
  produced.value = value;
  /** @type {HTMLButtonElement} */ (host.querySelector(`#${pid} .set-prod`)).click();
  await whenApplicationPresented();
  await settled();
}

const JotMessage = UiSchema.TaggedEnum({ Jotted: { words: Schema.String } });
// A widget that shows its `note` input beside its authored children, and keeps what
// the user types beside them in its Model alone.
const Jotting = Html.component({
  name: "Jotting",
  props: Schema.Struct({
    ...widgetProps,
    note: Schema.optional(InputReading()),
  }),
  model: Schema.String,
  message: JotMessage,
}).make({
  init: () => "",
  update: { Jotted: (_$, { words }) => words },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.span.class("note").children(h.props.note?.value ?? ""),
          h.input
            .class("jot")
            .prop("value", model)
            .on("input", ({ value }) => JotMessage.Jotted({ words: value })),
          renderSource(h, h.props.children ?? []),
        ),
      ),
    ),
});

// The errors the user is told of that `pattern` matches.
const told = (/** @type {RegExp} */ pattern) =>
  readAtom(errorsAtom)
    .map(({ message }) => message)
    .filter((message) => pattern.test(message));

test("a failed input withdraws its value from the consumer, which stays drawn with what the user did in it through a revision, is said once, and draws its value again once the input recovers", async () => {
  produced.value = "first";
  const producerTag = registerWidget(
    `lf-effect-${++tags}`,
    NoteProducer,
    PRODUCES_NOTE,
  );
  const consumerTag = registerWidget(`lf-effect-${++tags}`, Jotting, READS_NOTE);
  const pid = `prod-${tags}`;
  const cid = `cons-${tags}`;
  const errors = [];
  const onError = (/** @type {Event} */ event) => {
    errors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  const markup = (/** @type {string} */ title) =>
    `<${producerTag} id="${pid}"></${producerTag}>` +
    `<${consumerTag} id="${cid}" for="${pid}" title="${title}"><p>authored</p></${consumerTag}>`;
  const mountedTree = mountMarkup(markup("Notes"), { onError });
  const consumer = () => mountedTree.host.querySelector(consumerTag);
  try {
    await whenApplicationPresented();
    await settled();
    assert.equal(consumer().querySelector(".note")?.textContent, "first");
    assert.equal(consumer().querySelector(".lf-error"), null);
    const jot = /** @type {HTMLInputElement} */ (consumer().querySelector(".jot"));
    jot.value = "half a thought";
    jot.dispatchEvent(new Event("input", { bubbles: true }));
    await settled();

    // An uncloneable value fails the consumer's input (not the code updating the
    // producer): the consumer stays drawn, with the user's words, and shows no value
    // as current, and the user is told why once, with no box in the widget.
    await produce(mountedTree.host, pid, { bad: () => {} });
    assert.equal(consumer().hasAttribute("data-lf-failed"), true);
    assert.equal(consumer().querySelector(".lf-error"), null);
    assert.equal(told(/cannot be copied/).length, 1);
    assert.equal(errors.length, 0, "no widget failure event");
    assert.equal(consumer().querySelector("p")?.textContent, "authored");
    assert.equal(consumer().querySelector(".note")?.textContent, "");
    assert.equal(consumer().querySelector(".jot"), jot);
    assert.equal(jot.value, "half a thought");

    // A revision that changes only the widget's own attributes keeps the view and the
    // words while the input stays failed.
    mountedTree.revise(markup("Renamed notes"));
    await whenApplicationPresented();
    await settled();
    assert.equal(consumer().getAttribute("title"), "Renamed notes");
    assert.equal(consumer().querySelector(".note")?.textContent, "");
    assert.equal(consumer().querySelector(".jot"), jot);
    assert.equal(jot.value, "half a thought");

    // The recovered value draws in the same view, which is rendered again, and the
    // error clears.
    await produce(mountedTree.host, pid, "recovered");
    assert.equal(consumer().hasAttribute("data-lf-failed"), false);
    assert.equal(consumer().hasAttribute("data-lf-rendered"), true);
    assert.equal(consumer().querySelector(".note")?.textContent, "recovered");
    assert.equal(consumer().querySelector(".jot"), jot);
    assert.equal(jot.value, "half a thought");
    assert.deepEqual(told(/cannot be copied/), []);
  } finally {
    mountedTree.close();
  }

  // A widget whose input fails on connect draws with no value, and its input's
  // recovery draws in the same view.
  produced.value = { bad: () => {} };
  const dropped = createStateAtom(false);
  const Drop = Mount.make("DropAfterRecover", {}, () =>
    Effect.sync(() => {
      dropped.set(true);
      return Component.noop;
    }),
  );
  const Recovering = Html.component({
    name: "RecoveringMount",
    props: Schema.Struct({
      ...widgetProps,
      note: Schema.optional(InputReading()),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
    reads: { gone: shared(dropped, "recovering-gone") },
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.output
            .onMount(Drop())
            .children(h.reads.gone ? "none" : (h.props.note?.value ?? "none")),
        ),
      ),
  });
  const recTag = registerWidget(`lf-effect-${++tags}`, Recovering, READS_NOTE);
  const pid2 = `prod2-${tags}`;
  const cid2 = `cons2-${tags}`;
  const connectErrors = [];
  const onConnectError = (/** @type {Event} */ event) => {
    connectErrors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  const mounted2 = mountMarkup(
    `<${producerTag} id="${pid2}"></${producerTag}>` +
      `<${recTag} id="${cid2}" for="${pid2}"><p>authored</p></${recTag}>`,
    { onError: onConnectError },
  );
  try {
    await whenApplicationPresented();
    await settled();
    const consumer = mounted2.host.querySelector(recTag);
    const output = consumer.querySelector("output");
    assert.equal(consumer.querySelector(".lf-error"), null);
    assert.equal(shown(consumer), "none");
    assert.equal(consumer.hasAttribute("data-lf-failed"), true);
    assert.equal(connectErrors.length, 0);

    await produce(mounted2.host, pid2, "good");
    assert.equal(consumer.hasAttribute("data-lf-failed"), false);
    assert.equal(consumer.querySelector("output"), output);
  } finally {
    mounted2.close();
  }
});

test("a widget whose module loads after its input failed draws no value it was given before", async () => {
  produced.value = "early";
  const producerTag = registerWidget(
    `lf-effect-${++tags}`,
    NoteProducer,
    PRODUCES_NOTE,
  );
  const held = Promise.withResolvers();
  globalThis[Symbol.for("leaf.test.heldJotting")] = { held: held.promise, Jotting };
  const heldTag = registerWidget(
    `lf-effect-${++tags}`,
    `const { held, Jotting } = globalThis[Symbol.for("leaf.test.heldJotting")];
     await held;
     export default Jotting;`,
    READS_NOTE,
  );
  const pid = `jot-prod-${tags}`;
  const mountedTree = mountMarkup(
    `<${producerTag} id="${pid}"></${producerTag}>` +
      `<${heldTag} id="jot-${tags}" for="${pid}"><p>authored</p></${heldTag}>`,
    { onError: (/** @type {Event} */ event) => event.stopPropagation() },
  );
  try {
    await settled();
    produced.value = { bad: () => {} };
    /** @type {HTMLButtonElement} */ (
      mountedTree.host.querySelector(`#${pid} .set-prod`)
    ).click();
    await settled();
    held.resolve(undefined);
    await whenApplicationPresented();
    await settled();
    const widget = mountedTree.host.querySelector(heldTag);
    assert.equal(widget.hasAttribute("data-lf-failed"), true);
    assert.equal(widget.querySelector(".note")?.textContent, "");
    assert.equal(widget.querySelector("p")?.textContent, "authored");
  } finally {
    mountedTree.close();
    delete globalThis[Symbol.for("leaf.test.heldJotting")];
  }
});

// A widget that holds each trip Leaf makes to a place of its own until a press answers
// the oldest, with the place drawn, or with none where the trip names `none`; another
// press makes its view throw.
const TripMsg = UiSchema.TaggedEnum({
  Asked: { id: Schema.Number, key: Schema.String },
  Answered: {},
  Broke: {},
});
const Trip = Schema.Struct({ id: Schema.Number, key: Schema.String });
const Shelf = Html.component({
  name: "Shelf",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    held: Schema.Array(Trip),
    shown: Schema.NullOr(
      Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
    ),
    broken: Schema.Boolean,
  }),
  message: TripMsg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? TripMsg.Asked({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({ held: [], shown: null, broken: false }),
  update: {
    Asked: ($, trip) =>
      $.evolve({ held: (held) => [...held, { id: trip.id, key: trip.key }] }),
    Answered: ($) => {
      const [first, ...rest] = $.model.held;
      if (!first) return $;
      const at = first.key === "none" ? null : first.key;
      return $.evolve({ held: () => rest, shown: () => ({ id: first.id, at }) });
    },
    Broke: ($) => $.evolve({ broken: true }),
  },
  view: (h, { broken }) => {
    if (broken) throw new Error("cannot draw the shelf");
    return renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.button.class("answer").on("click", TripMsg.Answered()).children("Answer"),
          h.button.class("break").on("click", TripMsg.Broke()).children("Break"),
        ),
      ),
    );
  },
});

// A trip is an address and a number, so a second trip to one address is a new question,
// and only the widget's answer to the trip under way ends it.
test("a trip to a widget's place ends at its answer to that trip, at a newer trip, as the widget fails or as its seat closes, and not while its code is on its way", async () => {
  const held = Promise.withResolvers();
  globalThis[Symbol.for("leaf.test.heldShelf")] = { held: held.promise, Shelf };
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    `const { held, Shelf } = globalThis[Symbol.for("leaf.test.heldShelf")];
     await held;
     export default Shelf;`,
  );
  const id = `shelf-${tags}`;
  const shelf = { id, scope: PAGE_OUTPUT_SCOPE };
  const tree = mountMarkup(`<${tag} id="${id}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => event.stopPropagation(),
  });
  const widget = () => tree.host.querySelector(tag);
  const press = async (/** @type {string} */ name) => {
    widget().querySelector(`.${name}`)?.click();
    await settled();
  };
  /** @type {Map<string, unknown>} */
  const ended = new Map();
  const ask = (/** @type {string} */ name, /** @type {string} */ key) =>
    void askWidget(shelf, key)?.then((at) => ended.set(name, at));
  try {
    await settled();
    ask("while loading", "a");
    await settled();
    assert.equal(ended.has("while loading"), false, "a widget loading hasn't answered");
    held.resolve(undefined);
    await whenApplicationPresented();
    await settled();
    assert.equal(ended.has("while loading"), false, "a widget answers in its own time");
    // A newer trip, to the same place, ends the one under way with no answer, and the
    // widget's late answer to the first ends nothing.
    ask("again", "a");
    await settled();
    assert.equal(ended.get("while loading"), undefined);
    assert.ok(ended.has("while loading"));
    await press("answer");
    assert.equal(
      ended.has("again"),
      false,
      "an earlier trip's answer ends no later one",
    );
    await press("answer");
    assert.equal(ended.get("again"), "a");
    ask("nowhere", "none");
    await settled();
    await press("answer");
    assert.equal(ended.get("nowhere"), null, "a widget may have no such place");
    ask("failing", "b");
    await settled();
    await press("break");
    assert.ok(ended.has("failing"), "a failed widget ends the trip");
    assert.equal(ended.get("failing"), undefined);
  } finally {
    tree.close();
    delete globalThis[Symbol.for("leaf.test.heldShelf")];
  }
  const closing = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const trip = askWidget(shelf, "c");
    assert.ok(trip);
    closing.close();
    assert.equal(await trip, undefined, "a seat that closes ends the trip");
  } finally {
    closing.close();
  }
});

test("a widget whose input fails while it first draws is rendered once its last hold lets go and the input recovers", async () => {
  produced.value = "first";
  const drawing = createStateAtom(true);
  // A widget that shows its `note` input and holds its first presentation while
  // `drawing` says it is still drawing.
  const HeldNote = Html.component({
    name: "HeldNote",
    props: Schema.Struct({ ...widgetProps, note: Schema.optional(InputReading()) }),
    model: Schema.Null,
    message: Schema.Never,
    reads: { drawing: shared(drawing, "held-note-drawing") },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.span.class("note").children(h.props.note?.value ?? ""),
            h.reads.drawing ? Tell(h, { props: { busy: true } }) : null,
          ),
        ),
      ),
  });
  const producerTag = registerWidget(
    `lf-effect-${++tags}`,
    NoteProducer,
    PRODUCES_NOTE,
  );
  const consumerTag = registerWidget(`lf-effect-${++tags}`, HeldNote, READS_NOTE);
  const pid = `held-prod-${tags}`;
  const mountedTree = mountMarkup(
    `<${producerTag} id="${pid}"></${producerTag}>` +
      `<${consumerTag} id="held-${tags}" for="${pid}"></${consumerTag}>`,
    { onError: (/** @type {Event} */ event) => event.stopPropagation() },
  );
  const consumer = () => mountedTree.host.querySelector(consumerTag);
  try {
    await settled();
    assert.equal(consumer().querySelector(".note")?.textContent, "first");
    assert.equal(consumer().hasAttribute("data-lf-rendered"), false);

    // The input fails, then the widget's last hold lets go while it is failed.
    produced.value = { bad: () => {} };
    /** @type {HTMLButtonElement} */ (
      mountedTree.host.querySelector(`#${pid} .set-prod`)
    ).click();
    await settled();
    assert.equal(consumer().hasAttribute("data-lf-failed"), true);
    drawing.set(false);
    await settled();
    assert.equal(consumer().hasAttribute("data-lf-failed"), true);

    // Once the input recovers, the drawn widget is rendered.
    await produce(mountedTree.host, pid, "recovered");
    assert.equal(consumer().querySelector(".note")?.textContent, "recovered");
    assert.equal(consumer().hasAttribute("data-lf-failed"), false);
    assert.equal(consumer().hasAttribute("data-lf-rendered"), true);
  } finally {
    mountedTree.close();
  }
});

// A widget that draws each value in work of its own, which fails on a value starting
// "bad", and shows why while that is the value it has to draw. A value starting "slow"
// waits for the test to let it go (`slowDrawings`) and then fails.
/** @type {Map<string, PromiseWithResolvers<void>>} */
const slowDrawings = new Map();
const DrawingMessage = UiSchema.TaggedEnum({
  Failed: { value: Schema.String, reason: Schema.Defect() },
});
const Drawing = Mount.makeStream(
  "Drawing",
  { args: { value: Schema.String } },
  (_node, _args, changes) =>
    Stream.flatMap(
      changes,
      ({ value }) =>
        Stream.fromEffectDrain(
          Effect.promise(async () => {
            if (!value.startsWith("slow")) return;
            const drawing = Promise.withResolvers();
            slowDrawings.set(value, drawing);
            await drawing.promise;
          }),
        ).pipe(
          Stream.concat(
            /^(bad|slow)/.test(value)
              ? Stream.make(
                  DrawingMessage.Failed({
                    value,
                    reason: new Error(`cannot draw ${value}`),
                  }),
                )
              : Stream.empty,
          ),
        ),
      { concurrency: "unbounded" },
    ),
);
const Failing = Html.component({
  name: "Failing",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({
    failed: Schema.NullOr(DrawingMessage.cases.Failed),
  }),
  message: DrawingMessage,
}).make({
  init: () => ({ failed: null }),
  update: { Failed: ($, failed) => $.evolve({ failed: () => failed }) },
  view: (h, { failed }) => {
    const value = h.props.value?.value ?? "";
    return renderHost(h, (root) =>
      root.children(
        h.div.onMount(Drawing({ value })).children(
          h.output.children(value),
          h.input.attr("type", "text"),
          failed?.value === value &&
            Tell(h, {
              props: {
                failure: { reason: failed.reason, source: `row: ${value}` },
              },
            }),
        ),
      ),
    );
  },
});
const FAILING_DECL = {
  decl: {
    inputs: { data: { source: "source", property: "value", contract: "json/v1" } },
  },
};

test("a failure a widget shows stands beside its drawing for as long as its view places it, through redraws, and the page hears of it once each time", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Failing, FAILING_DECL);
  const src = `failing-${tags}`;
  await pushData({ [src]: "bad" });
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  /** @type {string[]} */
  const told = [];
  const onError = (/** @type {any} */ event) => {
    event.stopPropagation();
    told.push(`${event.target.id}: ${event.message}`);
  };
  mountedTree.host.addEventListener("error", onError);
  const settle = async () => {
    await whenApplicationPresented();
    await settled();
  };
  try {
    await settle();
    const el = mountedTree.host.querySelector(tag);
    const boxes = () =>
      [...el.querySelectorAll(":scope > .lf-error")].map((box) => ({
        head: box.querySelector(".lf-error-head")?.textContent,
        reason: box.querySelector(".lf-error-reason")?.textContent,
        source: box.querySelector(".lf-error-source")?.textContent,
      }));
    const failure = {
      head: `<${tag}> failed`,
      reason: "cannot draw bad",
      source: "row: bad",
    };
    assert.deepEqual(boxes(), [failure]);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(el.hasAttribute("data-lf-rendered"), false);
    assert.deepEqual(told, [`${src}: cannot draw bad`]);
    const field = el.querySelector("input");
    field.value = "typed";

    // A revision that changes neither the value nor its drawing leaves the failure.
    mountedTree.revise(`<${tag} id="${src}" source="${src}" note="revised"></${tag}>`);
    await settle();
    assert.deepEqual(boxes(), [failure]);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(told.length, 1);

    await pushData({ [src]: "good" });
    await settle();
    assert.deepEqual(boxes(), []);
    assert.equal(el.hasAttribute("data-lf-failed"), false);
    assert.equal(el.hasAttribute("data-lf-rendered"), true);

    await pushData({ [src]: "bad" });
    await settle();
    assert.deepEqual(boxes(), [failure]);
    assert.equal(told.length, 2);
    // The widget's own drawing stood throughout, with what the user typed in it.
    assert.equal(el.querySelector("input"), field);
    assert.equal(field.value, "typed");
  } finally {
    mountedTree.host.removeEventListener("error", onError);
    mountedTree.close();
  }
});

test("a drawing that fails once the widget shows a newer value leaves that value standing", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Failing, FAILING_DECL);
  const src = `stale-${tags}`;
  await pushData({ [src]: `slow-${src}` });
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = mountedTree.host.querySelector(tag);
    await pushData({ [src]: "good" });
    await settled();
    slowDrawings.get(`slow-${src}`)?.resolve();
    await settled();
    assert.equal(el.querySelector("output")?.textContent, "good");
    assert.equal(el.querySelector(".lf-error"), null);
    assert.equal(el.hasAttribute("data-lf-failed"), false);
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
  } finally {
    mountedTree.close();
  }
});

// A widget whose view throws the one `CANNOT_DRAW` on the value "bad", so every failure
// has the same reason, and draws any other value.
const CANNOT_DRAW = new Error("cannot draw bad");
const Picky = Html.component({
  name: "Picky",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    if (h.props.value?.value === "bad") throw CANNOT_DRAW;
    return renderHost(h, (root) =>
      root.children(h.output.children(h.props.value?.value ?? "")),
    );
  },
});

test("a widget whose draw fails stays failed when its data returns unchanged, and reports the same failure again once it has drawn", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Picky, {
    decl: {
      inputs: {
        data: { source: "source", property: "value", contract: "json/v1" },
      },
    },
  });
  const src = `picky-${tags}`;
  await pushData({ [src]: "bad" });
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error);
      event.stopPropagation();
    },
  });
  try {
    await whenApplicationPresented();
    await settled();
    // Each try and failure view draws the widget's element anew.
    const el = () => mountedTree.host.querySelector(tag);
    assert.equal(el().hasAttribute("data-lf-failed"), true);
    assert.equal(errors.length, 1);

    // The same value in a new revision is a new reading for the seat, but the box's
    // props are equal, so the box draws nothing new: the seat stays failed and holds
    // none of the page's presentation. Not awaited, since a held presentation would
    // hold the delivery too.
    void pushData({ [src]: "bad" });
    await settled();
    assert.equal(el().hasAttribute("data-lf-failed"), true);
    assert.deepEqual(readApplicationPresentation().pending, []);
    assert.equal(errors.length, 1);

    // Once the widget has drawn, failing with the same reason is a new failure.
    await pushData({ [src]: "good" });
    await whenApplicationPresented();
    await settled();
    assert.equal(el().hasAttribute("data-lf-rendered"), true);
    await pushData({ [src]: "bad" });
    await whenApplicationPresented();
    await settled();
    assert.equal(el().hasAttribute("data-lf-failed"), true);
    assert.equal(errors.length, 2);
  } finally {
    mountedTree.close();
  }
});

// A widget whose view always throws: the input value itself where it is an object,
// `null` for "null", and a new `Error` with one message for any other string. `drawn`
// counts its views.
let drawn = 0;
const Thrower = Html.component({
  name: "Thrower",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    drawn += 1;
    const value = h.props.value?.value;
    if (value && typeof value === "object") throw value;
    if (value === "null") throw null;
    throw new Error("cannot draw that");
  },
});

/** Mount one `Thrower` bound to its own source, recording the failures it reports. */
async function mountThrower(first) {
  const tag = registerWidget(`lf-effect-${++tags}`, Thrower, {
    decl: {
      inputs: { data: { source: "source", property: "value", contract: "json/v1" } },
    },
  });
  const id = `thrower-${tags}`;
  await pushData({ [id]: first });
  /** @type {unknown[]} */
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${id}" source="${id}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error);
      event.stopPropagation();
    },
  });
  await whenApplicationPresented();
  const deliver = (/** @type {unknown} */ value) => pushData({ [id]: value });
  return { errors, deliver, el: mountedTree.host.querySelector(tag), mountedTree };
}

test("a widget that throws its own input draws and reports it once while polls deliver the same value", async () => {
  drawn = 0;
  const { errors, deliver, el, mountedTree } = await mountThrower({ cause: "same" });
  try {
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    await deliver({ cause: "same" });
    await deliver({ cause: "same" });
    assert.equal(drawn, 1);
    assert.equal(errors.length, 1);
  } finally {
    mountedTree.close();
  }
});

test("a widget whose first draw throws null reports one failure", async () => {
  const { errors, el, mountedTree } = await mountThrower("null");
  try {
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(errors.length, 1);
  } finally {
    mountedTree.close();
  }
});

test("a view that gives renderHost what stands in the root, not the root, is told what to return", async () => {
  const Keyed = Html.component({
    name: "Keyed",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(
        h,
        /** @type {any} */ (
          () => withKeys(h, { title: "Keyed", rows: [] }, () => h.div.children("drawn"))
        ),
      ),
  });
  const tag = registerWidget(`lf-effect-${++tags}`, Keyed);
  /** @type {string[]} */
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="keyed-${tags}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error.message);
      event.stopPropagation();
    },
  });
  try {
    await whenApplicationPresented();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /renderHost's callback returns the root it is given/);
  } finally {
    mountedTree.close();
  }
});

test("a widget that omits renderHost or returns another Html.Element fails into WidgetHostFailure and recovers when it draws its root", async () => {
  const OmitRoot = Html.component({
    name: "OmitRoot",
    props: Schema.Struct({ ...widgetProps, data: Schema.optional(InputReading()) }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => {
      const mode = /** @type {any} */ (h.props.data?.value);
      if (mode === "ok")
        return renderHost(h, (root) => root.children(h.output.children("ok")));
      if (mode === "impostor") return renderHost(h, () => h.div.children("impostor"));
      if (mode === "discard") {
        renderHost(h, (root) => root);
        return h.div.children("discarded");
      }
      return h.div.children("missing root");
    },
  });
  const tag = registerWidget(`lf-effect-${++tags}`, OmitRoot, {
    decl: {
      inputs: { data: { source: "source", property: "data", contract: "json/v1" } },
    },
  });
  const id = `omit-${tags}`;
  await pushData({ [id]: "omit" });
  /** @type {string[]} */
  const errors = [];
  const mountedTree = mountMarkup(
    `<${tag} id="${id}" source="${id}"><p>authored</p></${tag}>`,
    {
      onError: (/** @type {Event} */ event) => {
        errors.push(/** @type {ErrorEvent} */ (event).error.message);
        event.stopPropagation();
      },
    },
  );
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    assert.ok(el);
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(el.hasAttribute("data-lf-rendered"), false);
    assert.equal(el.querySelector("p")?.textContent, "authored");
    assert.equal(errors.length, 1);
    assert.match(errors[0], new RegExp(`<${tag}>.*renderHost`));

    // Returning a different Html.Element from renderHost's callback also fails into WidgetHostFailure.
    await pushData({ [id]: "impostor" });
    await whenApplicationPresented();
    assert.equal(
      mountedTree.host.querySelector(tag)?.hasAttribute("data-lf-failed"),
      true,
    );
    assert.equal(errors.length, 2);
    assert.match(errors[1], new RegExp(`<${tag}>.*renderHost`));

    // Calling renderHost and discarding its return value also fails into WidgetHostFailure.
    await pushData({ [id]: "discard" });
    await whenApplicationPresented();
    assert.equal(
      mountedTree.host.querySelector(tag)?.hasAttribute("data-lf-failed"),
      true,
    );
    assert.equal(errors.length, 3);

    // Updating props so the widget draws its root (with root.children(...)) recovers cleanly.
    await pushData({ [id]: "ok" });
    await whenApplicationPresented();
    const recovered = mountedTree.host.querySelector(tag);
    assert.ok(recovered);
    assert.equal(recovered.hasAttribute("data-lf-failed"), false);
    assert.equal(recovered.hasAttribute("data-lf-rendered"), true);
    assert.equal(shown(recovered), "ok");

    // Dropping renderHost on a later update transitions back into WidgetHostFailure.
    await pushData({ [id]: "omit" });
    await whenApplicationPresented();
    const failedAgain = mountedTree.host.querySelector(tag);
    assert.ok(failedAgain);
    assert.equal(failedAgain.hasAttribute("data-lf-failed"), true);
    assert.equal(failedAgain.hasAttribute("data-lf-rendered"), false);
    assert.equal(errors.length, 4);
  } finally {
    mountedTree.close();
  }
});

test("a nested component whose fallback rethrows surfaces its real error instead of Rooted's renderHost message", async () => {
  const Inner = Html.component({
    name: "InnerFail",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: () => {
      throw new Error("cannot draw inner");
    },
  });
  const Wrapped = Html.component({
    name: "WrappedFail",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      Inner(h, {
        key: "inner",
        props: h.props,
        fallback: ({ cause }) => {
          throw Cause.squash(cause);
        },
      }),
  });
  const KeyedFail = Html.component({
    name: "KeyedFail",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      withKeys(h, { title: "Keys", rows: [] }, () => {
        throw new Error("cannot draw keys");
      }),
  });
  const wrappedTag = registerWidget(`lf-effect-${++tags}`, Wrapped);
  const keyedTag = registerWidget(`lf-effect-${++tags}`, KeyedFail);
  /** @type {string[]} */
  const errors = [];
  const mountedTree = mountMarkup(
    `<${wrappedTag} id="wrap-${tags}"></${wrappedTag}><${keyedTag} id="keys-${tags}"></${keyedTag}>`,
    {
      onError: (/** @type {Event} */ event) => {
        errors.push(/** @type {ErrorEvent} */ (event).error.message);
        event.stopPropagation();
      },
    },
  );
  try {
    await whenApplicationPresented();
    const wrapEl = mountedTree.host.querySelector(wrappedTag);
    const keyEl = mountedTree.host.querySelector(keyedTag);
    assert.ok(wrapEl?.hasAttribute("data-lf-failed"));
    assert.ok(keyEl?.hasAttribute("data-lf-failed"));
    assert.match(
      wrapEl?.querySelector(".lf-error")?.textContent ?? "",
      /cannot draw inner/,
    );
    assert.match(
      keyEl?.querySelector(".lf-error")?.textContent ?? "",
      /cannot draw keys/,
    );
    assert.ok(errors.some((m) => m.includes("cannot draw inner")));
    assert.ok(errors.some((m) => m.includes("cannot draw keys")));
    assert.ok(!errors.some((m) => m.includes("must draw renderHost")));
  } finally {
    mountedTree.close();
  }
});

test("each try of a widget that fails again reports its own failure, though the two read alike", async () => {
  const { errors, deliver, el, mountedTree } = await mountThrower("bad");
  try {
    assert.equal(errors.length, 1);
    // New props try the widget again, and it throws another Error with the same words.
    await deliver("worse");
    assert.equal(el.hasAttribute("data-lf-failed"), true);
    assert.equal(errors.length, 2);
    assert.notEqual(errors[0], errors[1]);
  } finally {
    mountedTree.close();
  }
});

// A widget whose module, once it loads, cannot start.
const Unstartable = Html.component({
  name: "Unstartable",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => {
    throw new Error("cannot start");
  },
  update: {},
  view: (h) => renderHost(h, (root) => root.children(h.output.children("started"))),
});

test("a failed shadow sheet leaves a widget's words readable and its neighbor working", async (t) => {
  const shadowed = registerWidget(`lf-effect-${++tags}`, Verdict, {
    decl: { shadow: true },
  });
  const other = registerWidget(`lf-effect-${++tags}`, Verdict);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const tree = mountMarkup(
    `<${shadowed} id="garden"><p>A seedling</p></${shadowed}><${other} id="other"></${other}>`,
    { onError: (/** @type {Event} */ event) => event.stopPropagation() },
  );
  try {
    await whenApplicationPresented();
    assert.match(
      tree.host.querySelector("#garden .lf-error")?.textContent ?? "",
      /shadow\.css failed to load/,
    );
    assert.equal(tree.host.querySelector("#garden p")?.textContent, "A seedling");
    assert.ok(tree.host.querySelector("#other[data-lf-rendered]"));
  } finally {
    tree.close();
  }
});

test("each widget of a tag reports the new failure when another seat's mount loads its module again", async () => {
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    'throw new Error("module failed to load");',
  );
  /** @type {Record<string, unknown[]>} */
  const errors = { first: [], second: [] };
  const mountOne = (/** @type {"first" | "second"} */ id) =>
    mountMarkup(`<${tag} id="${tag}-${id}"><p>authored</p></${tag}>`, {
      onError: (/** @type {Event} */ event) => {
        errors[id].push(/** @type {ErrorEvent} */ (event).error);
        event.stopPropagation();
      },
    });
  const first = mountOne("first");
  /** @type {ReturnType<typeof mountMarkup> | null} */
  let second = null;
  try {
    await whenApplicationPresented();
    assert.equal(errors.first.length, 1);
    assert.match(String(errors.first[0]), /module failed to load/);

    // The next seat to mount the tag loads its module again, and this time the module
    // loads but its component throws as it starts, in both widgets.
    registerWidget(tag, Unstartable);
    second = mountOne("second");
    await whenApplicationPresented();
    assert.equal(errors.second.length, 1);
    assert.match(String(errors.second[0]), /cannot start/);
    assert.equal(errors.first.length, 2);
    assert.match(String(errors.first[1]), /cannot start/);
    for (const host of [first.host, second.host])
      assert.match(host.querySelector(".lf-error")?.textContent ?? "", /cannot start/);
  } finally {
    second?.close();
    first.close();
  }
});

test("a module whose load failed once is reported once for each widget of its tag, however many mount", async () => {
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    'throw new Error("module failed to load");',
  );
  /** @type {unknown[]} */
  const errors = [];
  const onError = (/** @type {Event} */ event) => {
    errors.push(/** @type {ErrorEvent} */ (event).error);
    event.stopPropagation();
  };
  /** @type {ReturnType<typeof mountMarkup>[]} */
  const trees = [];
  try {
    // Each mount loads the module again, which throws the same Error it threw first, and
    // shows that failure again in every widget of the tag.
    for (const id of ["a", "b", "c", "d"]) {
      trees.push(mountMarkup(`<${tag} id="${tag}-${id}"></${tag}>`, { onError }));
      await whenApplicationPresented();
    }
    await lazyWidgetFor(tag).preload();
    assert.equal(errors.length, 4);
    assert.equal(new Set(errors).size, 1);
    for (const tree of trees)
      assert.equal(tree.host.querySelector(tag)?.hasAttribute("data-lf-failed"), true);
  } finally {
    for (const tree of trees) tree.close();
  }
});

test("a module that fails to load again as it failed before is told once for each widget of its tag", async () => {
  // A browser rejects each import of a module whose fetch failed with a new error that
  // reads like the first; here each load evaluates a source of its own that throws one.
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    'throw new Error("module failed to load");',
  );
  /** @type {Record<string, unknown[]>} */
  const errors = { first: [], second: [] };
  const mountOne = (/** @type {"first" | "second"} */ id) =>
    mountMarkup(`<${tag} id="${tag}-${id}"></${tag}>`, {
      onError: (/** @type {Event} */ event) => {
        errors[id].push(/** @type {ErrorEvent} */ (event).error);
        event.stopPropagation();
      },
    });
  const first = mountOne("first");
  /** @type {ReturnType<typeof mountMarkup> | null} */
  let second = null;
  try {
    await whenApplicationPresented();
    registerWidget(tag, '// loaded again\nthrow new Error("module failed to load");');
    second = mountOne("second");
    await whenApplicationPresented();
    assert.equal(errors.second.length, 1);
    assert.notEqual(errors.second[0], errors.first[0]);
    assert.equal(errors.first.length, 1);
  } finally {
    second?.close();
    first.close();
  }
});

// A widget that holds the page's presentation and shows a failure beside its drawing
// while its value is "bad".
const Marked = Html.component({
  name: "Marked",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        Tell(h, { key: "hold", props: { busy: true } }),
        h.props.value?.value === "bad" &&
          Tell(h, {
            key: "failure",
            props: { failure: { reason: "cannot show bad" } },
          }),
        h.output.children(h.props.value?.value ?? ""),
      ),
    ),
});

test("a failure a widget withdraws and shows again is told again", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Marked, {
    decl: {
      inputs: { data: { source: "source", property: "value", contract: "json/v1" } },
    },
  });
  const id = `marked-${tags}`;
  // The widget holds the page's presentation, which would hold each delivery too.
  const deliver = async (/** @type {string} */ value) => {
    void pushData({ [id]: value });
    await settled();
  };
  await deliver("bad");
  /** @type {unknown[]} */
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${id}" source="${id}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error);
      event.stopPropagation();
    },
  });
  const el = () => mountedTree.host.querySelector(tag);
  try {
    await settled();
    assert.equal(errors.length, 1);
    assert.match(
      el()?.querySelector(".lf-error")?.textContent ?? "",
      /cannot show bad/,
    );
    await deliver("good");
    assert.equal(el()?.querySelector(".lf-error"), null);
    await deliver("bad");
    assert.match(
      el()?.querySelector(".lf-error")?.textContent ?? "",
      /cannot show bad/,
    );
    assert.equal(errors.length, 2);
  } finally {
    mountedTree.close();
  }
});

// A box that keeps the words of its widget's `say` verb in Leaf's draft for it, as a
// verb recording typed words does (extending-verbs.md).
const KeepWords = Mount.make(
  "KeepWords",
  { args: { id: Schema.String } },
  (/** @type {HTMLTextAreaElement} */ box, { id }) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const key = { id, verb: "say" };
      const atom = Draft.family(key);
      box.value = registry.get(atom)?.text ?? "";
      const typed = () => registry.set(atom, box.value);
      box.addEventListener("input", typed);
      yield* Draft.register(key, { input: box });
      const stop = registry.subscribe(atom, (value) => (box.value = value?.text ?? ""));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          box.removeEventListener("input", typed);
          stop();
        }),
      );
      return Component.noop;
    }),
);
// A widget whose view draws that box, and throws on any value that starts "bad".
const Sayer = Html.component({
  name: "Sayer",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    if (h.props.value?.value?.startsWith("bad")) throw new Error("cannot draw bad");
    return renderHost(h, (root) =>
      root.children(h.textarea.onMount(KeepWords({ id: h.props.id ?? "" }))),
    );
  },
});

test("a widget whose view throws while the user types in it shows their draft in its failure view until it draws it again", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Sayer, {
    decl: {
      inputs: {
        data: { source: "source", property: "value", contract: "json/v1" },
      },
      verbs: { say: { record: { kind: "body" } } },
    },
  });
  const id = `sayer-${tags}`;
  await pushData({ [id]: "good" });
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${id}" source="${id}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(/** @type {ErrorEvent} */ (event).error);
      event.stopPropagation();
    },
  });
  const words = Draft.family({ id, verb: "say" });
  const widget = () => mountedTree.host.querySelector(tag);
  try {
    await whenApplicationPresented();
    await settled();
    const box = /** @type {HTMLTextAreaElement} */ (widget().querySelector("textarea"));
    box.focus();
    box.value = "Unsent words";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    documentRuntime.registry.set(
      Draft.family({ id, verb: "say", unit: "row 2" }),
      "Unsent words on a row",
    );

    // The view throws while the user's words stand in its box, which goes with it.
    await pushData({ [id]: "bad" });
    await whenApplicationPresented();
    await settled();
    assert.equal(widget().hasAttribute("data-lf-failed"), true);
    assert.equal(widget().querySelector("textarea"), null);
    assert.equal(errors.length, 1);
    // The words wait in the widget's draft, and the failure view shows them where the
    // user can read, select and copy them.
    assert.equal(documentRuntime.registry.get(words)?.text, "Unsent words");
    const shown = () => widget().querySelector(".lf-error pre.lf-unsent");
    assert.deepEqual(
      [...widget().querySelectorAll(".lf-error pre.lf-unsent")].map(
        (/** @type {Element} */ pre) => pre.textContent,
      ),
      ["Unsent words", "Unsent words on a row"],
    );
    assert.equal(shown()?.closest("[inert]"), null);
    assert.equal(
      widget().querySelector(".lf-error-draft-label")?.textContent,
      "Your draft",
    );
    assert.equal(
      widget().querySelector(".lf-error-draft-copy")?.getAttribute("aria-label"),
      "Copy draft",
    );

    // A retry that fails again still shows them.
    await pushData({ [id]: "bad again" });
    await whenApplicationPresented();
    await settled();
    assert.equal(errors.length, 2);
    assert.equal(shown()?.textContent, "Unsent words");

    // Once the widget draws again, its box holds them.
    await pushData({ [id]: "good" });
    await whenApplicationPresented();
    await settled();
    assert.equal(widget().hasAttribute("data-lf-rendered"), true);
    assert.equal(widget().querySelector("textarea")?.value, "Unsent words");
  } finally {
    documentRuntime.registry.set(words, null);
    documentRuntime.registry.set(
      Draft.family({ id, verb: "say", unit: "row 2" }),
      null,
    );
    mountedTree.close();
  }
});

// A widget that sends `lf-pinged` when its button is pressed, and whose view throws on
// the value "bad".
const PingMessage = UiSchema.TaggedEnum({ Pressed: {} });
// The widget's own element, which its events go out from.
const PingerRoot = Renderer.ref("Pinger.root");
// Tells page scripts of a press with an `lf-pinged` event from the widget's element, as a
// package documents an event for them.
const Ping = Command.make("Ping", { args: { times: Schema.Number } }, ({ times }) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const root = Option.getOrNull(yield* refs.lookup(PingerRoot));
    root?.dispatchEvent(
      new CustomEvent("lf-pinged", {
        bubbles: true,
        composed: true,
        detail: { times },
      }),
    );
    return Component.noop;
  }),
);
const Pinger = Html.component({
  name: "Pinger",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Number,
  message: PingMessage,
}).make({
  init: () => 0,
  update: {
    Pressed: ($) => $.set($.model + 1).run(Ping.make({ times: $.model + 1 })),
  },
  view: (h) => {
    if (h.props.value?.value === "bad") throw new Error("cannot ping bad");
    return renderHost(h, (root) =>
      root
        .ref(PingerRoot)
        .children(h.button.on("click", PingMessage.Pressed()).children("Ping")),
    );
  },
});

test("a widget's events and its failure reach the page as events on its element, before and after it fails", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Pinger, {
    decl: {
      inputs: {
        data: { source: "source", property: "value", contract: "json/v1" },
      },
    },
  });
  const id = `pinger-${tags}`;
  await pushData({ [id]: "good" });
  /** @type {Event[]} */
  const errors = [];
  const mountedTree = mountMarkup(`<${tag} id="${id}" source="${id}"></${tag}>`, {
    onError: (/** @type {Event} */ event) => {
      errors.push(event);
      event.stopPropagation();
    },
  });
  /** @type {CustomEvent[]} */
  const pings = [];
  const heard = (/** @type {Event} */ event) =>
    pings.push(/** @type {CustomEvent} */ (event));
  document.addEventListener("lf-pinged", heard);
  const widget = () => mountedTree.host.querySelector(tag);
  const press = () =>
    /** @type {HTMLButtonElement} */ (widget().querySelector("button")).click();
  try {
    await whenApplicationPresented();
    await settled();
    press();
    await settled();
    assert.equal(pings.length, 1);
    assert.equal(pings[0].target, widget());
    assert.equal(pings[0].bubbles, true);
    assert.equal(pings[0].detail.times, 1);

    await pushData({ [id]: "bad" });
    await whenApplicationPresented();
    await settled();
    assert.equal(widget()?.hasAttribute("data-lf-failed"), true);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].target, widget());
    assert.match(
      String(/** @type {ErrorEvent} */ (errors[0]).error),
      /cannot ping bad/,
    );

    // The widget draws anew once its value can be drawn, and its events reach the page.
    await pushData({ [id]: "good" });
    await whenApplicationPresented();
    await settled();
    assert.equal(widget()?.hasAttribute("data-lf-rendered"), true);
    press();
    await settled();
    assert.equal(pings.length, 2);
    assert.equal(pings[1].target, widget());
    assert.equal(pings[1].detail.times, 1);
    assert.equal(errors.length, 1);
  } finally {
    document.removeEventListener("lf-pinged", heard);
    mountedTree.close();
  }
});

test("a nested widget's event and failure belong to the nested widget's element, and the widget around it hears each once", async () => {
  const inner = registerWidget(`lf-effect-${++tags}`, Pinger, {
    decl: {
      inputs: {
        data: { source: "source", property: "value", contract: "json/v1" },
      },
    },
  });
  const outer = registerWidget(`lf-effect-${++tags}`, Verdict);
  const id = `pinger-${tags}`;
  await pushData({ [id]: "good" });
  /** @type {Event[]} */
  const errors = [];
  const mountedTree = mountMarkup(
    `<${outer} id="around-${tags}"><p>Words.</p><${inner} id="${id}" source="${id}"></${inner}></${outer}>`,
    {
      onError: (/** @type {Event} */ event) => {
        errors.push(event);
        event.stopPropagation();
      },
    },
  );
  /** @type {{ target: EventTarget | null; at: EventTarget | null }[]} */
  const pings = [];
  const around = () => mountedTree.host.querySelector(outer);
  const nested = () => mountedTree.host.querySelector(inner);
  const heard = (/** @type {Event} */ event) =>
    pings.push({ target: event.target, at: event.currentTarget });
  try {
    await whenApplicationPresented();
    await settled();
    around()?.addEventListener("lf-pinged", heard);
    nested()?.querySelector("button")?.click();
    await settled();
    assert.deepEqual(pings, [{ target: nested(), at: around() }]);

    await pushData({ [id]: "bad" });
    await whenApplicationPresented();
    await settled();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].target, nested());
    assert.equal(around()?.hasAttribute("data-lf-failed"), false);
  } finally {
    around()?.removeEventListener("lf-pinged", heard);
    mountedTree.close();
  }
});

test("the author's children stand directly in the widget's element, so a child selector the page writes matches them", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const Plain = Html.component({
    name: "Plain",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.span.attr("data-lf-gen", "1").children("Drawn."),
          renderSource(h, h.props.children ?? []),
        ),
      ),
  });
  const plain = registerWidget(`lf-effect-${++tags}`, Plain);
  const mountedTree = mountMarkup(
    `<${plain} id="plain-${tags}"><p class="said">Said.</p><${tag} id="v-${tags}"></${tag}></${plain}>`,
  );
  try {
    await whenApplicationPresented();
    await settled();
    const said = mountedTree.host.querySelector("p.said");
    assert.equal(said?.matches(`${plain} > p.said`), true);
    assert.equal(
      mountedTree.host.querySelector(tag)?.matches(`${plain} > ${tag}`),
      true,
    );
    assert.equal(shown(mountedTree.host.querySelector(tag)), "none");
  } finally {
    mountedTree.close();
  }
});

test("authored(el) treats widget-drawn nodes inside a mounted host as generated and data-lf-authored nodes as authored", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const mountedTree = mountMarkup(
    `<p id="before">before</p><${tag} id="auth-${tags}"><p>authored</p></${tag}>`,
  );
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    const before = mountedTree.host.querySelector("#before");
    const output = el.querySelector("output");
    const p = el.querySelector("p");
    assert.ok(output);
    assert.ok(p);
    assert.equal(authored(el)(output), false);
    assert.equal(authored(el)(p), true);
    assert.equal(quoteFrom(textNodesUnder(el, "wrote")), "authored");
    const root = el.firstElementChild;
    const reading = pageText(mountedTree.host);
    const beforeSeg = reading.segments.find((seg) => before.contains(seg.node));
    const outSeg = reading.segments.find((seg) => output.contains(seg.node));
    assert.ok(beforeSeg && outSeg, "both prose and widget chrome appear in pageText");
    assert.equal(outSeg.gen, root);
    assert.equal(
      reading.fences.some(
        (f) =>
          f >= beforeSeg.rawStart + (beforeSeg.end - beforeSeg.start) &&
          f <= outSeg.rawStart,
      ),
      true,
      "unmarked widget chrome is fenced from surrounding prose",
    );
  } finally {
    mountedTree.close();
  }
});

test("bare text drawn directly into a mounted widget host reads as generated while renderSource text stays authored, even when words match or sit adjacent", async () => {
  const Repeated = Html.component({
    name: "RepeatedBareText",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          "Draft",
          h.span.children("mid"),
          renderSource(h, h.props.children ?? []),
        ),
      ),
  });
  const Adjacent = Html.component({
    name: "AdjacentBareText",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children("Note: ", renderSource(h, h.props.children ?? [])),
      ),
  });
  const repeatedTag = registerWidget(`lf-bare-repeat-${++tags}`, Repeated);
  const adjacentTag = registerWidget(`lf-bare-adj-${++tags}`, Adjacent);
  const mountedTree = mountMarkup(
    `<p id="before">before</p><${repeatedTag} id="rep-${tags}">Draft</${repeatedTag}><${adjacentTag} id="adj-${tags}">Draft</${adjacentTag}>`,
  );
  try {
    await whenApplicationPresented();
    const before = mountedTree.host.querySelector("#before");
    const repEl = mountedTree.host.querySelector(repeatedTag);
    const adjEl = mountedTree.host.querySelector(adjacentTag);
    assert.ok(before && repEl && adjEl);

    // Identical widget word beside identical authored word: only the authored word is in `wrote`.
    const repGen = [...repEl.childNodes].find(
      (n) => n.nodeType === Node.TEXT_NODE && n.data === "Draft",
    );
    const repAuth = repEl.querySelector('[data-lf-authored="text"]')?.firstChild;
    assert.ok(repGen && repAuth);
    assert.equal(authored(repEl)(repGen), false);
    assert.equal(isAuthoredNode(repGen), false);
    assert.equal(authored(repEl)(repAuth), true);
    assert.equal(isAuthoredNode(repAuth), true);
    assert.equal(quoteFrom(textNodesUnder(repEl, "wrote")), "Draft");

    // Adjacent widget prefix directly before authored text: does not coalesce, and only
    // the authored text stays in `wrote` while the prefix is fenced as generated.
    const adjGen = [...adjEl.childNodes].find(
      (n) => n.nodeType === Node.TEXT_NODE && n.data === "Note: ",
    );
    const adjAuth = adjEl.querySelector('[data-lf-authored="text"]')?.firstChild;
    assert.ok(adjGen && adjAuth);
    assert.equal(authored(adjEl)(adjGen), false);
    assert.equal(isAuthoredNode(adjGen), false);
    assert.equal(authored(adjEl)(adjAuth), true);
    assert.equal(isAuthoredNode(adjAuth), true);
    assert.equal(quoteFrom(textNodesUnder(adjEl, "wrote")), "Draft");

    const reading = pageText(mountedTree.host);
    const beforeSeg = reading.segments.find((seg) => before.contains(seg.node));
    const genSeg = reading.segments.find((seg) => seg.node === repGen);
    assert.ok(beforeSeg && genSeg);
    assert.equal(genSeg.gen, repEl);
    assert.equal(
      reading.fences.some(
        (f) =>
          f >= beforeSeg.rawStart + (beforeSeg.end - beforeSeg.start) &&
          f <= genSeg.rawStart,
      ),
      true,
      "bare generated text is fenced from surrounding prose",
    );
  } finally {
    mountedTree.close();
  }
});

test("withKeys names its scope on <tag> where its keys stand at the host, and on the element a view marks", async () => {
  const SplitKeys = Html.component({
    name: "SplitKeys",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          withKeys(
            h,
            {
              title: "Whole widget",
              at: "host",
              rows: [{ id: "split.root", title: "Root", keys: ["Alt+r"] }],
            },
            () => h.div.class("widget-root").children("root"),
          ),
          withKeys(
            h,
            {
              title: "Control only",
              rows: [{ id: "split.control", title: "Control", keys: ["Alt+c"] }],
            },
            (keys) => keys.scope(h.button).class("offered-control").children("ctrl"),
          ),
          renderSource(h, h.props.children ?? []),
        ),
      ),
  });
  const tag = registerWidget(`lf-split-keys-${++tags}`, SplitKeys);
  const mountedTree = mountMarkup(`<${tag} id="sk-${tags}"><p>authored</p></${tag}>`);
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    const ctrl = el?.querySelector(".offered-control");
    assert.ok(el && ctrl);
    const host = el.getAttribute("data-lf-key-scope");
    const own = ctrl.getAttribute("data-lf-key-scope");
    assert.ok(host && own && host !== own);
    assert.equal(el.querySelector("p")?.hasAttribute("data-lf-key-scope"), false);
    assert.equal(
      el.querySelector(".widget-root")?.hasAttribute("data-lf-key-scope"),
      false,
    );
  } finally {
    mountedTree.close();
  }
});

const Answering = UiSchema.TaggedEnum({ Picked: { id: Schema.String } });
// A widget asking a question: two answers, the second given, and a Done, which waits on
// the first.
const Asking = Html.component({
  name: "Asking",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Array(Schema.String),
  message: Answering,
}).make({
  init: () => ["no"],
  update: { Picked: ($, { id }) => [...$.model, id] },
  view: (h, picked) =>
    renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In the question",
            rows: [
              ...["yes", "no"].map((id) => ({
                id: `ask.${id}`,
                title: id,
                answer: true,
                message: Answering.Picked({ id }),
              })),
              {
                id: "ask.done",
                title: "Done",
                answer: true,
                when: picked.includes("yes"),
                message: Answering.Picked({ id: "done" }),
              },
            ],
          },
          () => h.output.children(picked.join(" ")),
        ),
      ),
    ),
});

/** The page asks the question of the widget `id`, whose context is `target`. */
function askQuestion(id, target) {
  const { questions } = servedReading("work lists on both sides").browser.views["1"];
  const asked = questions.find(({ source }) => source.kind === "widget");
  pushWidgetState({}, [
    {
      ...asked,
      id: `widget:${id}`,
      source: { ...asked.source, id },
      prompt: { text: null, target },
    },
  ]);
}

const press = async (/** @type {Element} */ on, /** @type {string} */ key) => {
  on.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await settled();
};

test("a digit answers a widget's question while the user is on the group round it, and nowhere outside", async () => {
  const tag = registerWidget(`lf-asking-${++tags}`, Asking);
  const id = `asking-${tags}`;
  const mountedTree = mountMarkup(
    `<p id="${id}-aside" tabindex="-1">Aside</p>` +
      `<section id="${id}-group" data-lf-reading-role="group" tabindex="-1">` +
      `<p>What the answer rests on.</p><${tag} id="${id}"></${tag}></section>`,
    { keys: true },
  );
  try {
    askQuestion(id, `${id}-group`);
    await whenApplicationPresented();
    await settled();
    const said = () => mountedTree.host.querySelector("output")?.textContent;
    const at = (/** @type {string} */ name) =>
      /** @type {HTMLElement} */ (mountedTree.host.querySelector(`#${name}`));
    at(`${id}-aside`).focus();
    await settled();
    await press(at(`${id}-aside`), "1");
    assert.equal(said(), "no");
    at(`${id}-group`).focus();
    await settled();
    // Done has its digit, and answers nothing until there is an answer to give.
    await press(at(`${id}-group`), "3");
    assert.equal(said(), "no");
    await press(at(`${id}-group`), "1");
    assert.equal(said(), "no yes");
    await press(at(`${id}-group`), "3");
    assert.equal(said(), "no yes done");
  } finally {
    mountedTree.close();
    pushWidgetState({});
  }
});

const listed = Atom.make(/** @type {readonly string[]} */ ([]));
// A widget whose answers are the ids the atom above holds, as a revision changes them.
const Listed = Html.component({
  name: "Listed",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Answering,
  reads: { ids: UiAtom.share(listed, { name: "Listed.ids" }) },
}).make({
  init: () => null,
  update: { Picked: ($) => $.model },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In the question",
            rows: h.reads.ids.map((id) => ({
              id: `pick.of-${id}`,
              title: id,
              answer: true,
              message: Answering.Picked({ id }),
            })),
          },
          () => h.output,
        ),
      ),
    ),
});

test("an answer named by a digit has that digit, and the others take those left", async () => {
  const tag = registerWidget(`lf-listed-${++tags}`, Listed);
  const id = `listed-${tags}`;
  const scale = Array.from({ length: 11 }, (_, score) => String(score));
  documentRuntime.registry.set(listed, scale);
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`, { keys: true });
  const digits = () =>
    keyReading(readAtom)
      ?.input.scopes.find(({ scope }) => scope === `question:widget:${id}`)
      ?.rows.map(({ title, keys }) => [title, ...keys]);
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    el.tabIndex = -1;
    el.focus();
    await settled();
    assert.deepEqual(digits(), [
      ...scale.slice(0, 10).map((score) => [score, score]),
      ["10"],
    ]);
    documentRuntime.registry.set(listed, ["2", "unsure", "5"]);
    await settled();
    assert.deepEqual(digits(), [
      ["2", "2"],
      ["unsure", "1"],
      ["5", "5"],
    ]);
  } finally {
    mountedTree.close();
  }
});

test("an answer keeps its digit as others come and go, and one that arrives takes the first digit no other has", async () => {
  const tag = registerWidget(`lf-listed-${++tags}`, Listed);
  const id = `listed-${tags}`;
  const digits = () =>
    keyReading(readAtom)
      ?.input.scopes.find(({ scope }) => scope === `question:widget:${id}`)
      ?.rows.map(({ title, keys }) => [title, ...keys]);
  const answers = async (/** @type {readonly string[]} */ ids) => {
    documentRuntime.registry.set(listed, ids);
    await settled();
    return digits();
  };
  documentRuntime.registry.set(listed, ["tea", "coffee"]);
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`, { keys: true });
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    el.tabIndex = -1;
    el.focus();
    await settled();
    assert.deepEqual(digits(), [
      ["tea", "1"],
      ["coffee", "2"],
    ]);
    assert.deepEqual(await answers(["milk", "tea", "coffee"]), [
      ["milk", "3"],
      ["tea", "1"],
      ["coffee", "2"],
    ]);
    // A question whose options are replaced again and again, beside answers that stay.
    for (const [one, other] of [
      ["juice", "water"],
      ["soup", "bread"],
    ])
      assert.deepEqual(await answers([one, other, "coffee"]), [
        [one, "1"],
        [other, "3"],
        ["coffee", "2"],
      ]);
    assert.deepEqual(await answers(["undo"]), [["undo", "1"]]);
    const ids = Array.from({ length: 10 }, (_, at) => `answer-${at}`);
    assert.deepEqual((await answers(ids))?.at(-1), ["answer-9"]);
  } finally {
    mountedTree.close();
  }
});

test("a key pressed away from a page's questions and with no tooltip standing reaches none of them", async (t) => {
  /** @type {string[]} */
  const updated = [];
  const log = {
    enabled: true,
    /** @param {any} entry */
    record: (entry) => void (entry._tag === "Update" && updated.push(entry.path)),
  };
  const Ran = UiSchema.TaggedEnum({ Pressed: { command: Schema.String } });
  const Page = Html.component({ name: "Page", model: Schema.Null, message: Ran }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      contents(h, [
        ...Array.from({ length: 40 }, (_, at) =>
          Asking(h, { key: `asking-${at}`, props: { id: `asking-${at}` } }),
        ),
        KeyScopeRows(h, {
          key: "page",
          props: {
            scope: {
              scope: "page",
              title: null,
              stands: "page",
              rows: [
                { command: "page.fold", title: "fold", keys: ["."], does: "runs" },
              ],
            },
          },
          onEmit: { Pressed: ({ command }) => Ran.Pressed({ command }) },
        }),
        Keys(h, { key: "keys" }),
        HintKeys(h, { key: "hint" }),
      ]),
  });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Page.pipe(Component.provide([TooltipDismissal])), {}, at),
    ).pipe(
      Effect.provide(documentRuntime.layer),
      Effect.provideService(MessageLog, log),
    ),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await settled();
  updated.length = 0;
  askKey({ scope: "page", command: "page.fold" });
  await settled();
  // The page's own commands and the page that runs the one pressed.
  assert.deepEqual(updated.map((path) => path.split("/").at(-1)).sort(), [
    "KeyScopeRows[page]",
    "Page",
  ]);
});

/** @param {Iterable<Node>} nodes */
const ids = (nodes) => [...nodes].map((node) => /** @type {Element} */ (node).id);

const PlacedMessage = UiSchema.TaggedEnum({ Hid: {} });
// A view that draws words beside `renderSource` placements, which a message takes away,
// placing later authored elements before the first.
const Placed = Html.component({
  name: "Placed",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ shown: Schema.Boolean }),
  message: PlacedMessage,
}).make({
  init: () => ({ shown: true }),
  update: { Hid: ($) => $.evolve({ shown: false }) },
  view: (h, { shown: isShown }) => {
    const elements = (h.props.children ?? []).filter(
      (node) => typeof node !== "string",
    );
    const [first, ...rest] = elements;
    return renderHost(h, (root) =>
      root.children(
        h.div.children(
          isShown ? h.p.children("drawn") : null,
          h.div.class("rest").children(renderSource(h, rest)),
          h.div.class("first").children(first ? renderSource(h, [first]) : null),
          h.button.on("click", PlacedMessage.Hid()).children("hide"),
        ),
      ),
    );
  },
});

test("renderSource keeps the author's nodes and their typed values as the view's own drawing changes, and draws them again on remount", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Placed);
  const markup = `<${tag} id="placed-${tags}"><aside id="a"><input id="typed"></aside><p id="b">B</p></${tag}>`;
  const mountedTree = mountMarkup(markup);
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    const first = el.querySelector(".first");
    assert.equal(el.querySelector("#b")?.parentElement, el.querySelector(".rest"));
    const typed = /** @type {HTMLInputElement} */ (el.querySelector("#typed"));
    assert.equal(typed.parentElement?.parentElement, first);
    typed.value = "kept words";
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await settled();
    assert.equal(el.querySelector("p:not([id])"), null);
    assert.equal(typed.isConnected, true);
    assert.equal(typed.value, "kept words");
    assert.equal(el.querySelector("#a")?.parentElement, first);
  } finally {
    mountedTree.close();
  }

  // Remounting draws the authored children in their slots again.
  const remounted = mountMarkup(markup);
  try {
    await whenApplicationPresented();
    const el = remounted.host.querySelector(tag);
    assert.equal(el.querySelector("#a")?.parentElement, el.querySelector(".first"));
    assert.equal(el.querySelector("#b")?.parentElement, el.querySelector(".rest"));
  } finally {
    remounted.close();
  }
});

// A view that shows all the author's children between two lines of its own inside
// `data-lf-authored`, marks the child named `a`, and draws code of its own in the place
// of what the `<pre>` named `code` holds.
const Holding = Html.component({
  name: "Holding",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.p.class("before").children("before"),
          h.div
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(
              (h.props.children ?? []).map((child) =>
                typeof child !== "string" && child.attrs.id === "a"
                  ? renderSource(h, child, { attrs: { "data-marked": "" } })
                  : typeof child !== "string" && child.attrs.id === "code"
                    ? renderSource(h, child, { children: h.code.children("drawn = 2") })
                    : renderSource(h, child),
              ),
            ),
          h.p.class("after").children("after"),
        ),
      ),
    ),
});

test("data-lf-authored / renderSource shows the author's children in order between drawn siblings and marks named children", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Holding);
  const mountedTree = mountMarkup(
    `<${tag} id="hold-${tags}"><aside id="a"><input id="typed"></aside><p id="b">B</p>` +
      `<pre id="code">authored = 1</pre></${tag}>`,
  );
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(tag);
    const holder = el.querySelector("[data-lf-authored]");
    assert.deepEqual(
      [...(holder?.parentElement?.children ?? [])].map((child) => child.className),
      ["before", "", "after"],
    );
    assert.deepEqual(ids(holder?.children ?? []), ["a", "b", "code"]);
    assert.equal(el.querySelector("#a")?.hasAttribute("data-marked"), true);
    assert.equal(el.querySelector("#b")?.hasAttribute("data-marked"), false);
    assert.ok(el.querySelector("#a #typed"));
    // The view's code takes the place of the markup the `<pre>` holds, drawn from its
    // Source.
    const code = /** @type {Element} */ (el.querySelector("#code"));
    assert.equal(code.textContent, "drawn = 2");
    assert.equal(drawnFrom(code)?.attrs.id, "code");
  } finally {
    mountedTree.close();
  }
});

test("a revision that adds or reorders the author's children updates them in order while keeping the widget mounted", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Verdict);
  const page = (/** @type {string} */ inner) => `<${tag} id="w">${inner}</${tag}>`;
  const two = '<p id="a">A</p><p id="b">B</p>';
  for (const [members, order] of [
    [`${two}<p id="c">C</p>`, ["a", "b", "c"]],
    [`<p id="z">Z</p>${two}`, ["z", "a", "b"]],
    ['<p id="b">B</p><p id="a">A</p>', ["b", "a"]],
  ]) {
    const mountedTree = mountMarkup(page(two));
    try {
      await whenApplicationPresented();
      const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
      const output = el.querySelector("output");
      mountedTree.revise(page(/** @type {string} */ (members)));
      await whenApplicationPresented();
      await settled();
      assert.equal(mountedTree.host.querySelector(tag), el, "the host stands");
      assert.equal(el.querySelector("output"), output, "the view stands");
      const authoredBox = el.querySelector("[data-lf-authored]");
      assert.deepEqual(ids(authoredBox?.children ?? []), order);
    } finally {
      mountedTree.close();
    }
  }
});

// A widget that draws the items `data.shelves` names, each list on a shelf of its own,
// each item a field keyed by its name. With `kept`, each item is a bound child, which
// Effect UI moves between shelves with its nodes.
const ShelfItem = Html.component({
  name: "ShelfItem",
  props: Schema.Struct({ name: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.input.attr("data-lf-item", h.props.name),
});
const Shelves = Html.component({
  name: "Shelves",
  props: Schema.Struct({
    ...widgetProps,
    data: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  children: ({ props }) => {
    const state = /** @type {{ shelves: string[][], kept?: boolean }} */ (
      props.data?.value
    );
    return {
      items: Component.childMany(ShelfItem, {
        keys: state?.kept ? state.shelves.flat() : [],
        props: (name) => ({ name }),
      }),
    };
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { shelves: lists, kept: isKept } =
      /** @type {{shelves: string[][], kept?: boolean}} */ (
        h.props.data?.value ?? { shelves: [] }
      );
    const items = (/** @type {string[]} */ list) =>
      isKept
        ? list.map((name) => h.children.items(name))
        : list.map((name) => h.input.key(name).attr("data-lf-item", name));
    return renderHost(h, (root) =>
      root.children(
        h.div.children(
          lists.map((list, shelf) =>
            h.section.key(`shelf-${shelf}`).children(items(list)),
          ),
        ),
      ),
    );
  },
});

/** Mount a `Shelves` widget fed by a page data source. */
async function shelves(/** @type {{shelves: string[][], kept?: boolean}} */ initial) {
  const tag = registerWidget(`lf-effect-${++tags}`, Shelves, {
    decl: {
      inputs: {
        data: { source: "source", property: "data", contract: "json/v1" },
      },
    },
  });
  const src = `shelves-${tags}`;
  await pushData({ [src]: initial });
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  await whenApplicationPresented();
  const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
  const item = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement | null} */ (
      el.querySelector(`[data-lf-item="${name}"]`)
    );
  const setState = async (next) => {
    await pushData({ [src]: next });
    await whenApplicationPresented();
  };
  return { el, item, setState, close: mountedTree.close };
}

test("an item a new state moves along its shelf keeps its node, the user and their words", async () => {
  const { el, item, setState, close } = await shelves({
    shelves: [["moved", "kept"]],
  });
  const before = /** @type {HTMLInputElement} */ (item("moved"));
  before.focus();
  before.value = "unsent";
  try {
    await setState({ shelves: [["kept", "moved"]] });
    assert.equal(item("moved"), before);
    assert.equal(el.querySelector("section")?.lastElementChild, before);
    assert.equal(document.activeElement, before);
    assert.equal(before.value, "unsent");
  } finally {
    close();
  }
});

test("a bound row a nested widget moves keeps the user while the widget around it redraws", async () => {
  const Around = Html.component({
    name: "Around",
    props: Schema.Struct({
      ...widgetProps,
      data: Schema.optional(InputReading()),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.p.children(
              /** @type {{label?: string}} */ (h.props.data?.value)?.label ?? "",
            ),
            renderSource(h, h.props.children ?? []),
          ),
        ),
      ),
  });
  const decl = {
    inputs: {
      data: { source: "source", property: "data", contract: "json/v1" },
    },
  };
  const innerTag = registerWidget(`lf-effect-${++tags}`, Shelves, { decl });
  const outerTag = registerWidget(`lf-effect-${++tags}`, Around, { decl });
  const outerSrc = `around-${tags}`;
  const innerSrc = `inner-rows-${tags}`;
  await pushData({
    [outerSrc]: { label: "before" },
    [innerSrc]: { shelves: [["a", "b"], []], kept: true },
  });
  const mountedTree = mountMarkup(
    `<${outerTag} id="${outerSrc}" source="${outerSrc}">` +
      `<${innerTag} id="${innerSrc}" source="${innerSrc}"></${innerTag}>` +
      `</${outerTag}>`,
  );
  try {
    await whenApplicationPresented();
    const el = mountedTree.host.querySelector(outerTag);
    const row = /** @type {HTMLInputElement} */ (
      el.querySelector('[data-lf-item="b"]')
    );
    row.focus();
    // In one task, the nested widget moves the row and the widget around it redraws.
    await pushData({
      [innerSrc]: { shelves: [["a"], ["b"]], kept: true },
      [outerSrc]: { label: "after" },
    });
    await whenApplicationPresented();
    assert.equal(el.querySelector('[data-lf-item="b"]'), row);
    assert.equal(document.activeElement, row);
  } finally {
    mountedTree.close();
  }
});

test("a bound item a new state moves to another shelf keeps its node, the user and their words", async () => {
  const { el, item, setState, close } = await shelves({
    shelves: [["moved"], []],
    kept: true,
  });
  const before = /** @type {HTMLInputElement} */ (item("moved"));
  before.focus();
  before.value = "unsent";
  try {
    await setState({ shelves: [[], ["moved"]], kept: true });
    assert.equal(item("moved"), before);
    assert.equal(before.parentElement, el.querySelectorAll("section")[1]);
    assert.equal(document.activeElement, before);
    assert.equal(before.value, "unsent");
  } finally {
    close();
  }
});

const Pressed = UiSchema.TaggedEnum({ Pressed: {} });

// A widget that counts its button's presses in its Model, and draws a field for each
// item `data.items` names, keyed by its name.
const Tally = Html.component({
  name: "Tally",
  props: Schema.Struct({
    ...widgetProps,
    data: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({ presses: Schema.Number }),
  message: Pressed,
}).make({
  init: () => ({ presses: 0 }),
  update: { Pressed: ($) => ({ presses: $.model.presses + 1 }) },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.button.on("click", Pressed.Pressed()).children(String(model.presses)),
          /** @type {{items: string[]}} */ (
            h.props.data?.value ?? { items: [] }
          ).items.map((name) => h.input.key(name).attr("data-lf-item", name)),
        ),
      ),
    ),
});

async function tally(/** @type {string[]} */ items) {
  const tag = registerWidget(`lf-effect-${++tags}`, Tally, {
    decl: {
      inputs: {
        data: { source: "source", property: "data", contract: "json/v1" },
      },
    },
  });
  const src = `tally-${tags}`;
  await pushData({ [src]: { items } });
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  await whenApplicationPresented();
  const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
  const item = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement | null} */ (
      el.querySelector(`[data-lf-item="${name}"]`)
    );
  const drawn = () =>
    [...el.querySelectorAll("input")].map((input) => input.dataset.lfItem).join();
  const setItems = (next) => pushData({ [src]: { items: next } });
  return { el, item, drawn, setItems, close: mountedTree.close };
}

test("rapid updates across flushes settle with every draw in", async () => {
  const { el, drawn, setItems, close } = await tally(["a", "b", "c"]);
  /** @type {string[]} */
  const before = [];
  try {
    // The press's own draw queues Effect UI's flush. The first update draws in it, and
    // the second, made once it has run, draws in the next.
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    queueMicrotask(() => {
      before.push(drawn());
      void setItems(["a", "c"]);
    });
    void setItems(["a", "b", "c", "d"]);
    await settled();
    await whenApplicationPresented();
    assert.deepEqual(before, ["a,b,c,d"]);
    assert.equal(el.querySelector("button")?.textContent, "1");
    assert.equal(drawn(), "a,c");
  } finally {
    close();
  }
});

test("a live revision that rebinds a widget's source keeps the user on a bound row", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Shelves, {
    decl: {
      inputs: { data: { source: "source", property: "data", contract: "json/v1" } },
    },
  });
  const id = `rev-${tags}`;
  await pushData({
    [`${id}-1`]: { shelves: [["a", "moved", "c"], []], kept: true },
    [`${id}-2`]: { shelves: [["a", "c"], ["moved"]], kept: true },
  });
  const tree = mountMarkup(`<${tag} id="${id}" source="${id}-1"></${tag}>`);
  try {
    await whenApplicationPresented();
    const item = (/** @type {string} */ name) =>
      /** @type {HTMLInputElement | null} */ (
        tree.host.querySelector(`${tag} [data-lf-item="${name}"]`)
      );
    item("moved")?.focus();
    tree.revise(`<${tag} id="${id}" source="${id}-2"></${tag}>`);
    await whenApplicationPresented();
    await settled();
    assert.ok(
      item("moved")?.closest("section")?.previousElementSibling,
      "moved to the second shelf",
    );
    assert.equal(document.activeElement, item("moved"));
  } finally {
    tree.close();
  }
});

const Picked = UiSchema.TaggedEnum({
  ClickedDone: { name: Schema.String },
  ClickedLater: { name: Schema.String },
  ClickedShow: { name: Schema.String },
});
const Row = Html.ref("Rows.row", "button");
const silent = () => Component.noop;

const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    open: Schema.Array(Schema.String),
    later: Schema.Array(Schema.String),
  }),
  message: Picked,
}).make({
  init: () => ({ open: ["a", "b", "c"], later: [] }),
  update: {
    ClickedDone: ($, { name }) => {
      const open = $.model.open;
      const next = open[open.indexOf(name) + 1] ?? open[open.indexOf(name) - 1];
      return $.evolve({ open: open.filter((row) => row !== name) }).run(
        HtmlCommand.focus(Row.at(next ?? ""), silent),
      );
    },
    ClickedLater: ($, { name }) =>
      $.evolve({
        open: $.model.open.filter((row) => row !== name),
        later: [...$.model.later, name],
      }).run(HtmlCommand.focus(Row.at(name), silent)),
    ClickedShow: ($, { name }) =>
      $.run(HtmlCommand.scrollIntoView(Row.at(name), silent, { block: "nearest" })),
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.section.children(
            model.open.map((name) =>
              h.button
                .key(name)
                .ref(Row.at(name))
                .on("click", Picked.ClickedDone({ name }))
                .on("keydown", (/** @type {{key: string}} */ { key }) =>
                  key === "l"
                    ? Picked.ClickedLater({ name })
                    : key === "s"
                      ? Picked.ClickedShow({ name })
                      : undefined,
                )
                .children(name),
            ),
          ),
          h.section.children(
            model.later.map((name) =>
              h.button.key(name).ref(Row.at(name)).children(name),
            ),
          ),
        ),
      ),
    ),
});

async function mountRows() {
  const tag = registerWidget(`lf-effect-${++tags}`, Rows);
  const mountedTree = mountMarkup(`<${tag} id="rows-${tags}"></${tag}>`);
  await whenApplicationPresented();
  const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
  const row = (/** @type {string} */ name) =>
    [...el.querySelectorAll("button")].find((button) => button.textContent === name);
  return { el, row, close: mountedTree.close };
}

test("a row its own message takes away leaves the user where its update's HtmlCommand.focus names, placed as Leaf places focus", async () => {
  const { row, close } = await mountRows();
  /** @type {[Element | null, string][]} */
  const heard = [];
  const stop = onLocationChange((node, cause) => heard.push([node, cause]));
  const { focus } = HTMLElement.prototype;
  /** @type {[HTMLElement, FocusOptions | undefined][]} */
  const asked = [];
  HTMLElement.prototype.focus = function (options) {
    asked.push([this, options]);
    focus.call(this, options);
  };
  try {
    row("b")?.focus();
    heard.length = asked.length = 0;
    row("b")?.click();
    await settled();
    assert.equal(row("b"), undefined);
    assert.equal(document.activeElement, row("c"));
    // Through `focusDestination`: it says the move, and it never scrolls the page.
    assert.deepEqual(heard.at(-1), [row("c"), "move"]);
    assert.deepEqual(
      asked.map(([node, options]) => [node, options?.preventScroll]),
      [[row("c"), true]],
    );
  } finally {
    HTMLElement.prototype.focus = focus;
    stop();
    close();
  }
});

test("a row its own message moves to another parent keeps the user on it, where it now stands", async () => {
  const { el, row, close } = await mountRows();
  try {
    const before = row("a");
    before?.focus();
    before?.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
    await settled();
    assert.equal(row("a")?.parentElement, el.querySelectorAll("section")[1]);
    assert.equal(document.activeElement, row("a"));
  } finally {
    close();
  }
});

test("a row its update brings into view moves by Leaf's reveal, never the browser's", async () => {
  const { el, row, close } = await mountRows();
  const { scrollIntoView } = Element.prototype;
  /** @type {Element[]} */
  const native = [];
  Element.prototype.scrollIntoView = function () {
    native.push(this);
  };
  /** @type {unknown[]} */
  const failed = [];
  const onError = (/** @type {Event} */ event) => failed.push(event);
  el.addEventListener("error", onError);
  try {
    row("c")?.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
    await settled();
    assert.deepEqual(native, []);
    assert.deepEqual(failed, []);
  } finally {
    el.removeEventListener("error", onError);
    Element.prototype.scrollIntoView = scrollIntoView;
    close();
  }
});

test("unmounting a widget cancels a pending focus hold so focus placed elsewhere stays put and releases its output", async () => {
  const OutputWidget = Html.component({
    name: "OutputCloseWidget",
    props: Schema.Struct({
      ...widgetProps,
      note: Schema.optional(InputReading()),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
    reads: {
      leaf: {
        provider: Leaf,
        optional: true,
        report: (_model, { note }) => ({ outputs: { note: note?.value ?? "" } }),
      },
    },
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.button.attr("type", "button").children(h.props.note?.value ?? ""),
          ),
        ),
      ),
  });
  const tag = registerWidget(`lf-effect-${++tags}`, OutputWidget, {
    decl: {
      inputs: {
        note: { source: "source", property: "note", contract: "json/v1" },
      },
      outputs: { note: { contract: "json/v1" } },
    },
  });
  const src = `closing-${tags}`;
  await pushData({ [src]: "first" });
  const elsewhere = document.createElement("button");
  elsewhere.type = "button";
  elsewhere.textContent = "Elsewhere";
  document.body.append(elsewhere);
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    assert.equal(
      readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, src)?.outputs.note,
      "first",
    );

    // Focus inside the widget and trigger a redraw, then unmount and move focus elsewhere
    // before the redraw commits: the cancelled keeper must not steal focus.
    const inner = /** @type {HTMLButtonElement | null} */ (
      mountedTree.host.querySelector("button")
    );
    inner?.focus();
    void pushData({ [src]: "second" });
    mountedTree.close();
    elsewhere.focus();
    await settled();
    assert.equal(document.activeElement, elsewhere);
    assert.equal(readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, src), null);
  } finally {
    mountedTree.close();
    elsewhere.remove();
  }
});

const ViewerMessage = UiSchema.TaggedEnum({ Hid: {} });

// A views widget that shows its `activeView` prop, draws its authored members, and
// makes its own button inert when the button is pressed, as a deck makes a card it
// leaves inert.
const Viewer = Html.component({
  name: "Viewer",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ hid: Schema.Boolean }),
  message: ViewerMessage,
}).make({
  init: () => ({ hid: false }),
  update: { Hid: ($) => $.evolve({ hid: true }) },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.output.children(String(h.props.activeView ?? "none")),
          h.button
            .attr("type", "button")
            .attr("inert", model.hid ? "" : undefined)
            .on("click", ViewerMessage.Hid())
            .children("Hide"),
          renderSource(h, h.props.children ?? []),
        ),
      ),
    ),
});

async function viewer() {
  const tag = registerWidget(`lf-effect-${++tags}`, Viewer, {
    decl: { views: { members: "section" } },
  });
  const id = `viewer-${tags}`;
  const mountedTree = mountMarkup(
    `<${tag} id="${id}"><section id="${id}-a">A</section><section id="${id}-b">B</section></${tag}>`,
  );
  await whenApplicationPresented();
  await settled();
  const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
  return { el, id, close: mountedTree.close };
}

test("a views widget's activeView names no member until one is shown, and keeps the last one shown through a show of none", async () => {
  const { el, id, close } = await viewer();
  try {
    // Nothing in the address or the tab names a member, so the widget opens its first.
    assert.equal(shown(el), "none");
    Effect.runSync(viewsOf(el).show(el.querySelector(`#${id}-b`)));
    await whenApplicationPresented();
    await settled();
    assert.equal(shown(el), `${id}-b`);
    // A show of the member already shown changes nothing.
    Effect.runSync(viewsOf(el).show(el.querySelector(`#${id}-b`)));
    await whenApplicationPresented();
    await settled();
    assert.equal(shown(el), `${id}-b`);
    Effect.runSync(viewsOf(el).show(null));
    await whenApplicationPresented();
    await settled();
    assert.equal(shown(el), `${id}-b`);
  } finally {
    close();
  }
});

test("a page's views widget that shows another member once a revision takes its own away adds no step for Back", async () => {
  const { el, id, close } = await viewer();
  const before = location.href;
  el.setAttribute("data-lf-top-level-views", "");
  const [a, b] = el.querySelectorAll("section");
  try {
    Effect.runSync(viewsOf(el).show(b));
    const steps = history.length;
    b.remove();
    Effect.runSync(viewsOf(el).show(a));
    assert.equal(history.length, steps);
    assert.equal(location.hash, `#${id}-b`);
  } finally {
    close();
    history.replaceState(null, "", before);
  }
});

test("a views widget opens on the member the address names wherever its selector matches the member as CSS does", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, Viewer, {
    decl: { views: { members: ":is(section, article)" } },
  });
  const id = `viewer-${tags}`;
  const before = location.href;
  history.replaceState(null, "", `#${id}-b`);
  const mountedTree = mountMarkup(
    `<${tag} id="${id}"><section id="${id}-a">A</section><article id="${id}-b">B</article></${tag}>`,
  );
  try {
    await whenApplicationPresented();
    await settled();
    assert.equal(shown(mountedTree.host.querySelector(tag)), `${id}-b`);
    // Leaf marks each member, which travel to a hidden one reads.
    assert.equal(mountedTree.host.querySelectorAll("[data-lf-view]").length, 2);
  } finally {
    mountedTree.close();
    history.replaceState(null, "", before);
  }
});

test("a views widget's own redraw after it shows the view it opened on never lends its host a tab stop", async () => {
  const { el, id, close } = await viewer();
  try {
    // Showing the view the widget opens on names it once; later recomputations keep an
    // equal snapshot.
    Effect.runSync(viewsOf(el).show(el.querySelector(`#${id}-a`)));
    await whenApplicationPresented();
    await settled();
    const button = /** @type {HTMLButtonElement} */ (el.querySelector("button"));
    button.focus();
    button.click();
    await settled();
    assert.equal(button.inert, true);
    assert.notEqual(document.activeElement, el);
    assert.equal(el.hasAttribute("tabindex"), false);
  } finally {
    close();
  }
});

const GeneratedMessage = UiSchema.TaggedEnum({ Bumped: {} });

// A widget that draws a view switcher of its own (`data-lf-gen`, `data-lf-views`) with no
// `id`, and a button that draws it again.
const GeneratedViews = Html.component({
  name: "GeneratedViews",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ draws: Schema.Number }),
  message: GeneratedMessage,
}).make({
  init: () => ({ draws: 0 }),
  update: { Bumped: ($) => $.evolve({ draws: $.model.draws + 1 }) },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .attr("data-lf-gen", "1")
          .attr("data-lf-views", "")
          .attr("data-lf-view-members", "section")
          .children(
            h.section.attr("id", `${h.props.id}-one`).children("One"),
            h.section.attr("id", `${h.props.id}-two`).children("Two"),
          ),
        h.button
          .attr("type", "button")
          .on("click", GeneratedMessage.Bumped())
          .children(String(model.draws)),
      ),
    ),
});

test("a view switcher a widget draws with no id shows the member asked for, reveals one travel reaches, and keeps it through a redraw", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, GeneratedViews);
  const id = `generated-${tags}`;
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    const holder = /** @type {HTMLElement} */ (el.querySelector("[data-lf-views]"));
    const one = /** @type {HTMLElement} */ (holder.querySelector(`#${id}-one`));
    const two = /** @type {HTMLElement} */ (holder.querySelector(`#${id}-two`));
    assert.equal(holder.id, "");
    const heard = [];
    const hearing = Effect.runFork(
      Stream.runForEach(viewsOf(holder).reveals, (member) =>
        Effect.sync(() => heard.push(member.id)),
      ),
    );
    Effect.runSync(viewsOf(holder).show(two));
    await settled();
    assert.deepEqual([one.hidden, two.hidden], [true, false]);
    // Travel to the hidden member reveals it, and the widget hears which.
    reveal(one, () => true);
    await settled();
    assert.deepEqual([one.hidden, two.hidden], [false, true]);
    assert.deepEqual(heard, [`${id}-one`]);
    // A draw of the same holder keeps the member it shows.
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await settled();
    assert.equal(el.querySelector("button")?.textContent, "1");
    assert.deepEqual([one.hidden, two.hidden], [false, true]);
    Effect.runFork(Fiber.interrupt(hearing));
  } finally {
    mountedTree.close();
  }
});

const FlowMessage = UiSchema.TaggedEnum({
  Asked: { steps: Schema.Array(Schema.String) },
});
const FlowRoot = Renderer.ref("Flow.root");

// Tells Leaf of each member shown in `steps`, by suffix, one after another
// before the set draws again, from the set's own Command, as lf-tabs does.
const ShowSteps = Command.make(
  "ShowFlowSteps",
  { args: { steps: Schema.Array(Schema.String) } },
  ({ steps }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(FlowRoot));
      if (!host) return Component.noop;
      const member = (suffix) => host.querySelector(`[id="${host.id}-${suffix}"]`);
      for (const to of steps) yield* viewsOf(host).show(member(to));
      return Component.noop;
    }),
);

// A page-flow views widget that draws the member its `activeView` names, as lf-tabs
// does, and hides the rest, with a button for A→B then B→C before it draws again, and
// one for back to B from C.
const FlowViews = Html.component({
  name: "FlowViews",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: FlowMessage,
}).make({
  init: () => ({}),
  update: { Asked: ($, { steps }) => $.run(ShowSteps.make({ steps })) },
  view: (h) =>
    renderHost(h, (root) =>
      root.ref(FlowRoot).children(
        (h.props.children ?? []).map((child, index) =>
          typeof child === "string"
            ? child
            : renderSource(h, child, {
                attrs: {
                  hidden:
                    (h.props.activeView ?? (index === 0 ? child.attrs.id : null)) ===
                    child.attrs.id
                      ? undefined
                      : "",
                },
              }),
        ),
        h.button
          .attr("type", "button")
          .attr("data-past-b", "")
          .on("click", FlowMessage.Asked({ steps: ["b", "c"] }))
          .children("To C by B"),
        h.button
          .attr("type", "button")
          .attr("data-back-to-b", "")
          .on("click", FlowMessage.Asked({ steps: ["b"] }))
          .children("Back to B"),
      ),
    ),
});

test("a page-flow switch a later one supersedes before the set draws restores no place on a return", async () => {
  const tag = registerWidget(`lf-effect-${++tags}`, FlowViews, {
    decl: { views: { members: "section" }, flow: true },
  });
  const id = `flow-${tags}`;
  const mountedTree = mountMarkup(
    `<${tag} id="${id}"><section id="${id}-a">A</section><section id="${id}-b">B</section><section id="${id}-c">C</section></${tag}>`,
  );
  const { pageScroller } = await import("/runtime/dom/scrolling.js");
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    Effect.runSync(viewsOf(el).show(el.querySelector(`#${id}-a`)));
    document.body.style.height = "5000px";
    pageScroller.scrollTop = 100;
    // A→B, then B→C before the set draws: B's switch no longer stands when it does.
    /** @type {HTMLButtonElement} */ (el.querySelector("[data-past-b]")).click();
    await settled();
    await settled();
    assert.equal(el.querySelector(`#${id}-c`)?.hasAttribute("hidden"), false);
    // Back to B from further down: its place comes from this switch alone.
    pageScroller.scrollTop = 300;
    /** @type {HTMLButtonElement} */ (el.querySelector("[data-back-to-b]")).click();
    await settled();
    await settled();
    assert.equal(el.querySelector(`#${id}-b`)?.hasAttribute("hidden"), false);
    assert.equal(pageScroller.scrollTop, 300);
  } finally {
    document.body.style.height = "";
    mountedTree.close();
  }
});

test("Tell busy holds presentation per key and releases when its key disappears or the Seat unmounts", async () => {
  const HoldWidget = Html.component({
    name: "HoldWidget",
    props: Schema.Struct({
      ...widgetProps,
      keys: Schema.optional(InputReading()),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.output.children((h.props.keys?.value ?? []).join(",")),
            (h.props.keys?.value ?? []).map((key) =>
              Tell(h, { key, props: { busy: true } }),
            ),
          ),
        ),
      ),
  });

  // Through Seat, Tell busy holds `whenApplicationPresented()` until all keys
  // clear or the Seat unmounts.
  const tag = registerWidget(`lf-effect-${++tags}`, HoldWidget, {
    decl: {
      inputs: {
        keys: { source: "source", property: "keys", contract: "json/v1" },
      },
    },
  });
  const src = `hold-${tags}`;
  await pushData({ [src]: ["a", "b"] });
  /** @type {Set<object>} */
  const openHolds = new Set();
  const stopObserving = observePreparations((phase, identity) => {
    if (phase === "begin") openHolds.add(identity);
    else openHolds.delete(identity);
  });
  const mountedTree = mountMarkup(`<${tag} id="${src}" source="${src}"></${tag}>`);
  try {
    let presented = false;
    const wait = whenApplicationPresented().then(() => {
      presented = true;
    });
    await settled();
    assert.equal(presented, false);
    // Two keyed busy Tells own two distinct rendering holds once the module draw finishes.
    const bothOpen = new Set(openHolds);
    assert.equal(bothOpen.size, 2);

    // Removing key "a" ends only its hold; adding "c" starts a fresh distinct hold.
    void pushData({ [src]: ["b", "c"] });
    await settled();
    assert.equal(presented, false);
    assert.equal(openHolds.size, 2);
    const kept = [...bothOpen].filter((id) => openHolds.has(id));
    assert.equal(kept.length, 1);

    mountedTree.close();
    await wait;
    assert.equal(presented, true);
    assert.equal(openHolds.size, 0);
  } finally {
    stopObserving();
    mountedTree.close();
  }
});

test("widgetProps.state schema accepts WidgetState objects and undefined, and rejects non-objects", () => {
  const Props = Schema.Struct({ ...widgetProps });
  const isProps = Schema.is(Props);
  assert.equal(isProps({}), true);
  assert.equal(isProps({ state: undefined }), true);
  assert.equal(
    isProps({
      state: {
        choose: {
          action: "choose",
          value: ["a"],
          detail: { value: ["a"] },
          undoable: true,
          available: true,
          unavailable: null,
        },
      },
    }),
    true,
  );
  assert.equal(isProps({ state: null }), false);
  assert.equal(isProps({ state: "not-a-state" }), false);
});

test("declare() cleanup withdraws only keys it still owns and notifies layout", async () => {
  /** @type {(() => void)[]} */
  const cleanups = [];
  const label = createStateAtom("first");
  const Install = Mount.make(
    "InstallDeclared",
    { args: { label: Schema.String } },
    (node, _initial, changes) =>
      Effect.gen(function* () {
        yield* Stream.runForEach(changes, ({ label: nextLabel }) =>
          Effect.sync(() => {
            cleanups.push(
              declare(node, {
                lfParts: { read: () => [], find: () => null, label: () => nextLabel },
              }),
            );
          }),
        );
        return Component.noop;
      }),
  );
  const View = Html.component({
    name: "DeclaredOwnership",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
    reads: { label: shared(label, "decl-label") },
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(h.div.onMount(Install({ label: h.reads.label }))),
      ),
  });
  const tag = registerWidget(`lf-effect-${++tags}`, View);
  let layouts = 0;
  const onLayout = () => {
    layouts += 1;
  };
  const mountedTree = mountMarkup(`<${tag} id="decl-${tags}"></${tag}>`);
  mountedTree.host.addEventListener("lf-layout", onLayout);
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mountedTree.host.querySelector(tag));
    assert.equal(el.lfParts?.label("part"), "first");

    // Re-declare with a new label, then run the older cleanup: replacement stays intact.
    label.set("second");
    await settled();
    assert.equal(cleanups.length, 2);
    assert.equal(el.lfParts?.label("part"), "second");
    const layoutsBefore = layouts;
    cleanups[0]();
    assert.equal(el.lfParts?.label("part"), "second");
    assert.equal(layouts, layoutsBefore);

    // Running the owning cleanup withdraws the declaration and fires lf-layout.
    cleanups[1]();
    assert.equal(el.lfParts, undefined);
    assert.equal(layouts, layoutsBefore + 1);

    assert.throws(
      () => declare(document.body, { lfParts: undefined }),
      /declare: the node stands in no widget's drawing/,
    );
    assert.throws(
      () => declare(el, /** @type {any} */ ({ extra: 1 })),
      (error) =>
        error instanceof TypeError &&
        /declare: Leaf reads no extra off an element/.test(error.message),
    );
  } finally {
    mountedTree.host.removeEventListener("lf-layout", onLayout);
    mountedTree.close();
  }
});

const KeptMessage = UiSchema.TaggedEnum({
  Toggled: {},
  ClearedAtRest: {},
  Typed: { file: Schema.String, text: Schema.String },
  Closed: { file: Schema.String },
});
const keptDraftInput = createStateAtom(
  /** @type {{ op: "typed", file: string, text: string } | { op: "closed", file: string } | null} */ (
    null
  ),
);
const KeeperWrap = Kept.atom({
  key: "wrap",
  schema: Schema.Boolean,
  defaultValue: () => false,
});
const KeeperAtRest = Kept.atom({
  key: "atRest",
  schema: Schema.UndefinedOr(Schema.Boolean),
  defaultValue: () => undefined,
});
const KeeperDrafts = Kept.atom({
  key: "drafts",
  schema: Schema.Record(Schema.String, Schema.String),
  defaultValue: () => ({}),
});
// A widget that keeps a boolean choice, a clearable value, and a per-file record in
// `Kept.atom`s without duplicating them in Model.
const Keeper = Html.component({
  name: "Keeper",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: KeptMessage,
  reads: {
    wrap: { provider: KeeperWrap, select: (_model, props) => props },
    atRest: { provider: KeeperAtRest, select: (_model, props) => props },
    drafts: { provider: KeeperDrafts, select: (_model, props) => props },
  },
}).make({
  init: () => null,
  update: {
    Toggled: ($) => {
      const wrap = !$.reads.wrap;
      return $.run(KeeperWrap.set($.props, wrap), KeeperAtRest.set($.props, wrap));
    },
    ClearedAtRest: ($) => $.run(KeeperAtRest.set($.props, undefined)),
    Typed: ($, { file, text }) =>
      $.run(KeeperDrafts.set($.props, { ...$.reads.drafts, [file]: text })),
    Closed: ($, { file }) => {
      const { [file]: _closed, ...drafts } = $.reads.drafts;
      return $.run(KeeperDrafts.set($.props, drafts));
    },
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.button
            .class("toggle")
            .on("click", KeptMessage.Toggled())
            .children(h.reads.wrap ? "wrapped" : "plain"),
          h.button
            .class("clear-rest")
            .on("click", KeptMessage.ClearedAtRest())
            .children("Clear"),
          h.button
            .class("apply-draft")
            .on("click", () => {
              const next = keptDraftInput.peek();
              if (!next) return undefined;
              return next.op === "typed"
                ? KeptMessage.Typed({ file: next.file, text: next.text })
                : KeptMessage.Closed({ file: next.file });
            })
            .children("Apply"),
        ),
      ),
    ),
});
const keeperTag = registerWidget(`lf-effect-${++tags}`, Keeper);

/** Mount a `Keeper` under `id`, recording the names under which the tab's entries for
 *  `id` change, as they change. */
async function mountKeeper(/** @type {string} */ id) {
  /** @type {string[][]} */
  const written = [];
  const watched = [
    ["wrap", KeeperWrap.family({ id })],
    ["atRest", KeeperAtRest.family({ id })],
    ["drafts", KeeperDrafts.family({ id })],
  ];
  const stops = watched.map(([name, atom]) =>
    documentRuntime.registry.subscribe(atom, () => written.push(["kept", name])),
  );
  let mountedTree = mountMarkup(`<${keeperTag} id="${id}"></${keeperTag}>`);
  await whenApplicationPresented();
  await settled();
  const el = () =>
    /** @type {HTMLElement} */ (mountedTree.host.querySelector(keeperTag));
  const remount = async () => {
    mountedTree.close();
    await settled();
    mountedTree = mountMarkup(`<${keeperTag} id="${id}"></${keeperTag}>`);
    await whenApplicationPresented();
    await settled();
  };
  const restore = () => {
    for (const stop of stops) stop();
    mountedTree.close();
  };
  return { el, written, remount, close: () => mountedTree.close(), restore };
}

test("Kept.atom writes on update (never on start), restores on next mount without re-writing, and does not disturb focus", async () => {
  const { el, written, remount, restore } = await mountKeeper("keeps");
  try {
    assert.deepEqual(written, []);
    assert.equal(readAtom(KeeperWrap.family({ id: el().id })), false);
    assert.equal(readAtom(KeeperAtRest.family({ id: el().id })), undefined);
    const toggle = /** @type {HTMLButtonElement} */ (el().querySelector(".toggle"));
    toggle.focus();
    toggle.click();
    await settled();
    assert.equal(readAtom(KeeperWrap.family({ id: el().id })), true);
    assert.equal(readAtom(KeeperAtRest.family({ id: el().id })), true);
    assert.equal(document.activeElement, toggle);

    written.length = 0;
    await remount();
    assert.equal(el().querySelector(".toggle")?.textContent, "wrapped");
    // The values a root starts with are the tab's own, so mounting writes none.
    assert.deepEqual(written, []);
  } finally {
    restore();
  }
});

test("Kept.atom set with undefined clears that key while leaving other kept keys intact", async () => {
  const { el, restore } = await mountKeeper("rests");
  try {
    /** @type {HTMLButtonElement} */ (el().querySelector(".toggle")).click();
    await settled();
    assert.equal(readAtom(KeeperWrap.family({ id: el().id })), true);
    assert.equal(readAtom(KeeperAtRest.family({ id: el().id })), true);
    /** @type {HTMLButtonElement} */ (el().querySelector(".clear-rest")).click();
    await settled();
    assert.equal(readAtom(KeeperWrap.family({ id: el().id })), true);
    assert.equal(readAtom(KeeperAtRest.family({ id: el().id })), undefined);
  } finally {
    restore();
  }
});

test("a kept record is written whole under one key and read back by the next mount", async () => {
  const { el, written, remount, restore } = await mountKeeper("drafts");
  const applied = async (/** @type {Record<string, string>} */ draft) => {
    written.length = 0;
    keptDraftInput.set(draft);
    /** @type {HTMLButtonElement} */ (el().querySelector(".apply-draft")).click();
    await settled();
    return [...written];
  };
  const kept = () => readAtom(KeeperDrafts.family({ id: el().id }));
  const typed = (/** @type {string} */ file, /** @type {string} */ text) =>
    applied({ op: "typed", file, text });
  const write = ["kept", "drafts"];
  try {
    assert.deepEqual(await typed("a.md", "one"), [write]);
    assert.deepEqual(await typed("b.md", "two more"), [write]);
    assert.deepEqual(await applied({ op: "closed", file: "a.md" }), [write]);
    assert.deepEqual(kept(), { "b.md": "two more" });

    await remount();
    assert.deepEqual(await typed("c.md", "three"), [write]);
    assert.deepEqual(kept(), { "b.md": "two more", "c.md": "three" });
  } finally {
    restore();
  }
});

test("an element with no id responds in memory without writing to storage or sharing with another", async () => {
  const before = sessionStorage.length;
  const mountedTree = mountMarkup(
    `<${keeperTag}></${keeperTag}><${keeperTag}></${keeperTag}>`,
  );
  try {
    await whenApplicationPresented();
    await settled();
    const toggles = /** @type {NodeListOf<HTMLButtonElement>} */ (
      mountedTree.host.querySelectorAll(".toggle")
    );
    toggles[0].click();
    await settled();
    assert.equal(toggles[0].textContent, "wrapped");
    assert.equal(toggles[1].textContent, "plain");
    assert.equal(sessionStorage.length, before);
  } finally {
    mountedTree.close();
  }
});

test("a kept change made in the task that unmounts the widget is persisted", async () => {
  const { el, close, restore } = await mountKeeper("leaving");
  try {
    const element = el();
    /** @type {HTMLButtonElement} */ (element.querySelector(".toggle")).click();
    close();
    await settled();
    assert.equal(readAtom(KeeperWrap.family({ id: element.id })), true);
    assert.equal(readAtom(KeeperAtRest.family({ id: element.id })), true);
  } finally {
    restore();
  }
});

test("RecordAction with an attempt sends that generation of the verb's draft and no other", async () => {
  // A package's own widget, its verb's words kept where Leaf names them.
  const el = document.body.appendChild(document.createElement("lf-plan"));
  el.id = "plan";
  /** @type {Array<Record<string, unknown>>} */
  const actions = [];
  let nextOutcome = true;
  const plan = Draft.family({ id: "plan", verb: "write" });
  const readPlan = () => documentRuntime.registry.get(plan);
  const savePlan = (/** @type {string | null} */ text) =>
    documentRuntime.registry.set(plan, text);

  const recordLayer = leafServicesLayer({
    id: el.id,
    tag: el.localName,
    scope: PAGE_OUTPUT_SCOPE,
  }).pipe(
    Layer.provide(
      Layer.succeed(
        CommandDispatch,
        /** @type {any} */ ({
          recordWidgetAction: (_target, detail) => {
            actions.push(detail);
            // As Delivery does before the sender hears (host/delivery.js, `drainEffect`).
            return Promise.resolve().then(() => {
              if (nextOutcome) settleSent(detail.attempt);
              else keepRefusedWords([detail.attempt]);
              return nextOutcome ? { id: "e1" } : null;
            });
          },
        }),
      ).pipe(Layer.provideMerge(Layer.succeedContext(boot.context))),
    ),
  );
  const runRecord = (args) =>
    Effect.runPromise(
      Effect.flatMap(RecordAction, (record) => record(args)).pipe(
        Effect.provide(recordLayer),
      ),
    );
  try {
    // An admitted send records the generation's attempt and settles the draft. The
    // claim is made in the task that runs the command, so the generation has left the
    // draft's reading by the time it returns.
    savePlan("New words");
    const attempt = readPlan()?.attempt;
    assert.ok(attempt);
    const admitted = runRecord({
      verb: "write",
      detail: { value: "New words" },
      summary: "Wrote plan",
      attempt,
    });
    assert.equal(readPlan(), null);
    assert.equal(await admitted, "admitted");
    assert.deepEqual(actions, [
      {
        verb: "write",
        detail: { value: "New words" },
        summary: "Wrote plan",
        attempt,
        // What its undo gives back.
        wrote: { ctx: "widget:write:plan", text: "New words" },
      },
    ]);
    assert.equal(readPlan(), null);

    // A refusal gives the words back to the draft.
    savePlan("Newer words");
    nextOutcome = false;
    assert.equal(
      await runRecord({
        verb: "write",
        detail: { value: "Newer words" },
        attempt: readPlan()?.attempt,
      }),
      "refused",
    );
    assert.equal(actions.length, 2);
    assert.equal(readPlan()?.text, "Newer words");

    // Words written since the widget read the generation are not sent under it.
    const stale = readPlan()?.attempt;
    savePlan("Words written since");
    assert.equal(
      await runRecord({
        verb: "write",
        detail: { value: "Newer words" },
        attempt: stale,
      }),
      "unrecorded",
    );
    assert.equal(actions.length, 2);
    assert.equal(readPlan()?.text, "Words written since");
  } finally {
    savePlan(null);
    el.remove();
  }
});

test("leafServicesLayer routes RecordAction, UndoAction, OpenThread, ComposeThread, ThreadAction and Navigate from the widget's identity", async () => {
  const {
    leafServicesLayer,
    ComposeThread,
    Navigate,
    OpenThread,
    UndoAction,
    ThreadAction,
  } = await import("/runtime/host/leaf-services.js");
  /** @type {Array<[string, ...unknown[]]>} */
  const calls = [];
  const queue = document.createElement("section");
  queue.id = "queue-1";
  document.body.append(queue);
  const identity = Object.freeze({
    id: "scoped-widget",
    tag: "lf-plan",
    scope: PAGE_OUTPUT_SCOPE,
  });

  const serviceLayer = leafServicesLayer(identity).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          Notifications,
          /** @type {any} */ ({
            announce: () => {},
            notice: () => {},
            answerStep: () => {},
            gesture: () => {},
          }),
        ),
        Layer.succeed(
          CommandDispatch,
          /** @type {any} */ ({
            recordWidgetAction: (who, detail) => {
              calls.push(["record", who, detail]);
              return Promise.resolve({ id: "e1" });
            },
            takeBackWidgetAction: (who, args) => {
              calls.push(["takeBack", who, args]);
              return Promise.resolve({ id: "u1" });
            },
          }),
        ),
        Layer.succeed(
          ThreadActions,
          /** @type {any} */ ({
            composeThread: (caller, datum) => calls.push(["compose", caller, datum]),
            threadActions: {
              open: (thread, opts) => calls.push(["open", thread, opts]),
              reply: (...args) => {
                calls.push(["reply", args]);
                return Promise.resolve({ id: "r1" });
              },
            },
          }),
        ),
        Layer.succeed(
          PageNavigation,
          /** @type {any} */ ({
            goTo: (id, from) => {
              calls.push(["goTo", id, from]);
              return Promise.resolve(true);
            },
            nextWithin: (region) => {
              calls.push(["nextWithin", region]);
              return Promise.resolve(true);
            },
            navigateToDatum: (who, reference, datum, opts) => {
              calls.push(["navigateToDatum", who, reference, datum, opts]);
              return Promise.resolve(true);
            },
          }),
        ),
        Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
        Layer.succeed(ServerClient, /** @type {any} */ ({})),
        DocumentConfig.layer,
      ),
    ),
  );
  try {
    assert.equal(
      await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(RecordAction, (invoke) =>
            invoke({ verb: "choose", detail: { value: "a" } }),
          ),
          serviceLayer,
        ),
      ),
      "admitted",
    );
    assert.equal(
      await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(UndoAction, (invoke) => invoke({ verb: "choose" })),
          serviceLayer,
        ),
      ),
      "admitted",
    );
    assert.equal(
      await Effect.runPromise(
        Effect.provide(
          Effect.flatMap(ThreadAction, (invoke) =>
            invoke({
              action: { kind: "reply", thread: "t1", text: "ok" },
            }),
          ),
          serviceLayer,
        ),
      ),
      "admitted",
    );
    await Effect.runPromise(
      Effect.provide(
        Effect.flatMap(Navigate, (invoke) => invoke({ to: { work: "work-1" } })),
        serviceLayer,
      ),
    );
    await Effect.runPromise(
      Effect.provide(
        Effect.flatMap(Navigate, (invoke) =>
          invoke({ to: { nextQuestionIn: "queue-1" } }),
        ),
        serviceLayer,
      ),
    );
    await Effect.runPromise(
      Effect.provide(
        Effect.flatMap(Navigate, (invoke) =>
          invoke({
            to: {
              item: "row:1",
              reference: "for",
              success: "Found",
              missing: "Missing",
            },
          }),
        ),
        serviceLayer,
      ),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* (yield* OpenThread)({ thread: "t-open", part: "reply" });
        yield* (yield* ComposeThread)({ item: "row:2" });
      }).pipe(Effect.provide(serviceLayer)),
    );

    assert.deepEqual(calls, [
      ["record", identity, { verb: "choose", detail: { value: "a" } }],
      ["takeBack", identity, { verb: "choose" }],
      ["reply", ["t1", "ok", {}]],
      ["goTo", "work-1", identity],
      ["nextWithin", queue],
      [
        "navigateToDatum",
        identity,
        "for",
        "row:1",
        { focus: false, success: "Found", missing: "Missing" },
      ],
      ["open", "t-open", { part: "reply" }],
      ["compose", identity, "row:2"],
    ]);
  } finally {
    queue.remove();
  }
});

test("Seat supplies widgetProps.readonly and updates it when a revision moves a widget across an exhibit boundary", async () => {
  const Probe = Html.component({
    name: "ExhibitProbe",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.span.class("probe").children(h.props.readonly ? "quoted" : "live"),
        ),
      ),
  });
  const tag = registerWidget(`lf-exhibit-prop-${++tags}`, Probe);

  const mountedTree = mountMarkup(
    `<${tag} id="live"></${tag}><lf-sample id="ex"><${tag} id="quoted"></${tag}></lf-sample>`,
  );
  try {
    await whenApplicationPresented();
    const live = () => mountedTree.host.querySelector("#live");
    const quoted = () => mountedTree.host.querySelector("#quoted");
    assert.equal(live()?.querySelector(".probe")?.textContent, "live");
    assert.equal(quoted()?.querySelector(".probe")?.textContent, "quoted");

    // Moving `#live` into `<lf-sample>` updates `widgetProps.readonly`.
    mountedTree.revise(
      `<lf-sample id="ex"><${tag} id="quoted"></${tag}><${tag} id="live"></${tag}></lf-sample>`,
    );
    await whenApplicationPresented();
    await settled();
    assert.equal(live()?.querySelector(".probe")?.textContent, "quoted");

    // Moving `#live` back out restores `readonly: false`.
    mountedTree.revise(
      `<${tag} id="live"></${tag}><lf-sample id="ex"><${tag} id="quoted"></${tag}></lf-sample>`,
    );
    await whenApplicationPresented();
    await settled();
    assert.equal(live()?.querySelector(".probe")?.textContent, "live");
  } finally {
    mountedTree.close();
  }
});

// A widget that shows its `value` input and holds its first presentation while the
// atom `holding` says it is still drawing.
const heldReader = (/** @type {string} */ name, holding) =>
  Html.component({
    name,
    props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
    model: Schema.Null,
    message: Schema.Never,
    reads: { holding: shared(holding, `${name}-holding`) },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.output.children(h.props.value?.value ?? ""),
            h.reads.holding ? Tell(h, { props: { busy: true } }) : null,
          ),
        ),
      ),
  });

test("what a widget owes the page lasts while a page script keeps its element out of the document", async () => {
  const holding = createStateAtom(true);
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    heldReader("DetachedReader", holding),
    { decl: { content: "data" } },
  );
  const id = `detached-${tags}`;
  const region = `widget:${id}:render`;
  /** @type {string[]} */
  const phases = [];
  const stop = observePreparations((phase) => phases.push(phase));
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await settled();
    const el = /** @type {Element} */ (mountedTree.host.querySelector(tag));
    const parent = /** @type {Element} */ (el.parentElement);
    phases.length = 0;
    el.remove();
    await settled();
    assert.ok(readApplicationPresentation().pending.includes(region));
    assert.deepEqual(phases, []);

    // The widget runs on while it is out, so its work lands as it would in the page.
    holding.set(false);
    await whenApplicationRegionsPresented([region]);
    await settled();
    assert.deepEqual(phases, ["settle"]);
    parent.append(el);
    await settled();
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
    assert.deepEqual(phases, ["settle"]);
  } finally {
    stop();
    mountedTree.close();
  }
});

test("a widget that goes while it holds the page gives its work up, and one whose hold ends lands it", async () => {
  const holding = createStateAtom(true);
  const tag = registerWidget(
    `lf-effect-${++tags}`,
    heldReader("LeavingReader", holding),
    { decl: { content: "data" } },
  );
  /** @type {string[]} */
  const phases = [];
  const stop = observePreparations((phase) => phases.push(phase));
  const markup = (/** @type {string} */ id) => `<${tag} id="${id}"></${tag}>`;
  const mountedTree = mountMarkup(markup(`leaves-${tags}`));
  try {
    await settled();
    phases.length = 0;
    mountedTree.revise("");
    await settled();
    assert.deepEqual(phases, ["cancel"]);

    mountedTree.revise(markup(`stays-${tags}`));
    await settled();
    phases.length = 0;
    holding.set(false);
    await settled();
    assert.deepEqual(phases, ["settle"]);
  } finally {
    stop();
    mountedTree.close();
  }
});

test("a revision that redraws a data-scrollable widget as another tag at its id holds the page until the new widget has drawn", async () => {
  const holding = createStateAtom(false);
  const inputs = {
    decl: {
      inputs: { data: { source: "source", property: "value", contract: "json/v1" } },
    },
  };
  const firstTag = registerWidget(
    `lf-effect-${++tags}`,
    heldReader("FirstReader", holding),
    inputs,
  );
  const secondTag = registerWidget(
    `lf-effect-${++tags}`,
    heldReader("SecondReader", holding),
    inputs,
  );
  const id = `reader-${tags}`;
  await pushData({ [id]: "v1" });
  const mountedTree = mountMarkup(
    `<${firstTag} id="${id}" source="${id}"></${firstTag}>`,
  );
  try {
    await whenApplicationPresented();
    await settled();
    holding.set(true);
    mountedTree.revise(`<${secondTag} id="${id}" source="${id}"></${secondTag}>`);
    await settled();
    const delivered = pushData({ [id]: "v2" });
    await settled();
    assert.equal(mountedTree.host.querySelector("output")?.textContent, "v2");
    assert.equal(applicationPresented(), false);

    holding.set(false);
    await delivered;
  } finally {
    mountedTree.close();
  }
});

test("rebuilding a Seat layer presents cleanly and honors holds on the rebuilt layer", async () => {
  const Held = Html.component({
    name: "HeldOnAttr",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.span
            .class("face")
            .children(
              Object.hasOwn(h.props.attrs ?? {}, "data-hold")
                ? Tell(h, { key: "still-loading", props: { busy: true } })
                : null,
              h.props.id,
            ),
        ),
      ),
  });
  const tag = registerWidget(`lf-held-rebuild-${++tags}`, Held);
  const host = document.createElement("div");
  document.body.append(host);
  const makeNode = (id, hold) => ({
    tag,
    key: "shared-seat-key",
    attrs: hold ? { id, "data-hold": "" } : { id },
    children: [],
  });
  const tree = mountTree(host, [makeNode("held-before", true)]);
  try {
    await settled();
    const before = host.querySelector(tag);
    assert.equal(before?.hasAttribute("data-lf-rendered"), false);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-before:render"),
      true,
    );

    // Renaming `id` on the same Seat key while keeping a hold rebuilds `SeatedRoot`'s
    // layer; the rebuilt Seat stays unrendered until its own hold clears, then presents.
    tree.revise([makeNode("held-rebuilt", true)]);
    await settled();
    const rebuilt = host.querySelector(tag);
    assert.equal(rebuilt?.id, "held-rebuilt");
    assert.equal(rebuilt?.hasAttribute("data-lf-rendered"), false);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-rebuilt:render"),
      true,
    );

    tree.revise([makeNode("held-rebuilt", false)]);
    await whenApplicationPresented();
    await settled();
    assert.equal(rebuilt?.hasAttribute("data-lf-rendered"), true);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-rebuilt:render"),
      false,
    );

    // Rebuilding from an open hold to an unclaimed Seat presents without inheriting the
    // discarded layer's hold.
    tree.revise([makeNode("held-next", true)]);
    await settled();
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-next:render"),
      true,
    );
    tree.revise([makeNode("held-clear", false)]);
    await whenApplicationPresented();
    await settled();
    const cleared = host.querySelector(tag);
    assert.equal(cleared?.id, "held-clear");
    assert.equal(cleared?.hasAttribute("data-lf-rendered"), true);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-clear:render"),
      false,
    );

    // A later hold reopens presentation without clearing `data-lf-rendered`.
    tree.revise([makeNode("held-clear", true)]);
    await settled();
    assert.equal(cleared?.hasAttribute("data-lf-rendered"), true);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:held-clear:render"),
      true,
    );
    tree.revise([makeNode("held-clear", false)]);
    await whenApplicationPresented();
    assert.equal(cleared?.hasAttribute("data-lf-rendered"), true);
  } finally {
    tree.close();
    host.remove();
  }
});

test("the render check's replay draws every widget's state again and waits for what they draw", async () => {
  const { replayStates, replayDrawn, relativeReplays } =
    await import("../../server/render/render-probes/replay.ts");
  // Draws its state anew each time it is handed one, holding the page meanwhile.
  /** @type {PromiseWithResolvers<void>[]} */
  const drawings = [];
  const Redrawn = UiSchema.TaggedEnum({ Drew: { state: Schema.Any } });
  const DrawState = Mount.makeStream(
    "DrawState",
    { args: { state: Schema.Any } },
    (_node, _args, changes) =>
      Stream.mapEffect(changes, ({ state }) =>
        Effect.promise(async () => {
          const drawing = Promise.withResolvers();
          drawings.push(drawing);
          await drawing.promise;
          return Redrawn.Drew({ state });
        }),
      ),
  );
  const Slow = Html.component({
    name: "SlowState",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({ drawn: Schema.Any }),
    message: Redrawn,
  }).make({
    init: () => ({ drawn: null }),
    update: { Drew: ($, { state }) => $.evolve({ drawn: () => state }) },
    view: (h, { drawn }) =>
      renderHost(h, (root) =>
        root.children(
          h.output
            .onMount(DrawState({ state: h.props.state }))
            .children(
              "drawn",
              drawn !== h.props.state ? Tell(h, { props: { busy: true } }) : null,
            ),
        ),
      ),
  });
  const tag = registerWidget(`lf-effect-${++tags}`, Slow, {
    decl: { verbs: { decide: DECIDE_SPEC } },
  });
  const id = `replayed-${tags}`;
  pushWidgetState({ [id]: "ship" });
  const mountedTree = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await settled();
    assert.equal(drawings.length, 1);
    drawings[0]?.resolve();
    await whenApplicationPresented();

    replayStates();
    await settled();
    assert.equal(drawings.length, 2);
    assert.equal(replayDrawn(), false);
    drawings[1]?.resolve();
    while (!replayDrawn()) await settled();
    assert.deepEqual(relativeReplays(), []);
  } finally {
    mountedTree.close();
  }
});

// Effect UI starts a hundred Commands in one step and the rest a step later, so among
// many widgets a seat can hear of a busy `Tell` a step after the flush that placed it.
for (const count of [1, 60])
  test(`the render check's replay waits for each of ${count} widgets that hold the page a flush after its copy arrives`, async () => {
    const { replayStates, replayDrawn } =
      await import("../../server/render/render-probes/replay.ts");
    /** @type {PromiseWithResolvers<void>[]} */
    const drawings = [];
    const Copy = UiSchema.TaggedEnum({ Arrived: {}, Started: {}, Drew: {} });
    // Its update answers a new copy with a Command, whose answer places the busy `Tell` in the
    // next flush.
    const Start = Command.make(`test/StartCopy-${count}`, {}, () =>
      Effect.succeed(Copy.Started()),
    );
    const Aside = Command.make(
      `test/AsideCopy-${count}`,
      { args: { at: Schema.Number } },
      () => Effect.succeed(Component.noop),
    );
    const Finish = Command.make(`test/FinishCopy-${count}`, {}, () =>
      Effect.promise(async () => {
        const drawing = Promise.withResolvers();
        drawings.push(drawing);
        await drawing.promise;
        return Copy.Drew();
      }),
    );
    const Late = Html.component({
      name: `LateCopy-${count}`,
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({ drawing: Schema.Boolean }),
      message: Copy,
    }).make({
      init: () => ({ drawing: false }),
      onPropsChange: (props, previous) =>
        props.state === previous.state ? undefined : Copy.Arrived(),
      update: {
        Arrived: ($) => $.run(Start.make()),
        Started: ($) =>
          [1, 2, 3].reduce(
            (next, at) => next.run(Aside.make({ at })),
            $.evolve({ drawing: true }).run(Finish.make()),
          ),
        Drew: ($) => $.evolve({ drawing: false }),
      },
      view: (h, { drawing }) =>
        renderHost(h, (root) =>
          root.children(
            h.output.children(
              "drawn",
              drawing ? Tell(h, { props: { busy: true } }) : null,
            ),
          ),
        ),
    });
    const tag = registerWidget(`lf-effect-${++tags}`, Late, {
      decl: { verbs: { decide: DECIDE_SPEC } },
    });
    const ids = Array.from({ length: count }, (_, at) => `late-${tags}-${at}`);
    pushWidgetState(Object.fromEntries(ids.map((id) => [id, "ship"])));
    const mountedTree = mountMarkup(
      ids.map((id) => `<${tag} id="${id}"></${tag}>`).join(""),
    );
    try {
      await settled();
      await whenApplicationPresented();

      replayStates();
      await settled();
      assert.equal(drawings.length, count);
      assert.equal(replayDrawn(), false);
      for (const drawing of drawings) drawing.resolve();
      while (!replayDrawn()) await settled();
    } finally {
      mountedTree.close();
    }
  });

test("removing a held Seat and remounting the same identity without a hold renders cleanly", async () => {
  const Held = Html.component({
    name: "HeldReuse",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.span
            .class("face")
            .children(
              Object.hasOwn(h.props.attrs ?? {}, "data-hold")
                ? Tell(h, { key: "still-loading", props: { busy: true } })
                : null,
              h.props.id,
            ),
        ),
      ),
  });
  const tag = registerWidget(`lf-held-reuse-${++tags}`, Held);
  const host = document.createElement("div");
  document.body.append(host);
  const makeNode = (hold) => ({
    tag,
    key: "reuse-key",
    attrs: hold ? { id: "reuse", "data-hold": "" } : { id: "reuse" },
    children: [],
  });
  const tree = mountTree(host, [makeNode(true)]);
  try {
    await settled();
    const first = host.querySelector(tag);
    assert.equal(first?.hasAttribute("data-lf-rendered"), false);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:reuse:render"),
      true,
    );

    // Unmount and commit the removal before remounting the exact same tag, id, and key.
    tree.revise([]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(host.querySelector(tag), null);

    tree.revise([makeNode(false)]);
    await settled();
    const remounted = host.querySelector(tag);
    assert.equal(remounted?.hasAttribute("data-lf-rendered"), true);
    assert.equal(
      readApplicationPresentation().pending.includes("widget:reuse:render"),
      false,
    );
    await whenApplicationPresented();
  } finally {
    tree.close();
    host.remove();
  }
});

test("Tell busy runs in view on Flush 1 behind an unresolved Component.provide Layer", async () => {
  class DelayedService extends Context.Service()("DelayedService") {}
  const ready = Promise.withResolvers();
  const Inner = Html.component({
    name: "DelayedHoldWidget",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.span
            .class("face")
            .children(
              Object.hasOwn(h.props.attrs ?? {}, "data-hold")
                ? Tell(h, { props: { busy: true } })
                : null,
              h.props.id,
            ),
        ),
      ),
  });
  const Provided = Component.provide(
    Inner,
    Layer.effect(
      DelayedService,
      Effect.promise(() => ready.promise),
    ),
  );
  const tag = registerWidget(`lf-delayed-latch-${++tags}`, Provided);
  const id = `delayed-${tags}`;
  const host = document.createElement("div");
  document.body.append(host);
  const makeNode = (hold) => ({
    tag,
    key: "delayed-key",
    attrs: hold ? { id, "data-hold": "" } : { id },
    children: [],
  });
  const tree = mountTree(host, [makeNode(true)]);
  try {
    await settled();
    const el = host.querySelector(tag);
    assert.ok(el);
    assert.equal(el.hasAttribute("data-lf-rendered"), false);
    assert.equal(
      readApplicationPresentation().pending.includes(`widget:${id}:render`),
      true,
    );

    // Releasing the hold while the Layer stays pending still latches `data-lf-rendered`.
    tree.revise([makeNode(false)]);
    await whenApplicationPresented();
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
  } finally {
    ready.resolve({});
    tree.close();
    host.remove();
  }
});

test("PendingTaskEvent from a descendant holds whenApplicationPresented() without blocking data-lf-rendered", async () => {
  const deferred = Promise.withResolvers();
  const TaskWidget = Html.component({
    name: "TaskChildWidget",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div.class("child").onMount(
            Mount.make("DispatchTask", { args: {} }, (el) =>
              Effect.sync(() => {
                el.dispatchEvent(new PendingTaskEvent(deferred.promise));
                return Component.noop;
              }),
            )({}),
          ),
        ),
      ),
  });
  const tag = registerWidget(`lf-pending-task-${++tags}`, TaskWidget);

  const mountedTree = mountMarkup(`<${tag} id="pt-ok"></${tag}>`);
  try {
    let presented = false;
    const waitPresented = whenApplicationPresented().then(() => {
      presented = true;
    });
    await settled();
    const el = mountedTree.host.querySelector(tag);
    assert.ok(el);
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
    assert.equal(presented, false);

    deferred.resolve(undefined);
    await waitPresented;
    assert.equal(presented, true);
    assert.equal(el.hasAttribute("data-lf-rendered"), true);
  } finally {
    mountedTree.close();
  }
});

test("a widget writes its own marks and style on its element, where the author's inline style wins and a nested widget keeps its own", async () => {
  const MarkMsg = UiSchema.TaggedEnum({ Toggle: {} });
  const makeHostMarker = (tag) =>
    Html.component({
      name: `HostMarker_${tag}`,
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({ active: Schema.Boolean }),
      message: MarkMsg,
    }).make({
      init: () => ({ active: true }),
      update: { Toggle: ($) => $.evolve({ active: !$.model.active }) },
      view: (h, model) =>
        renderHost(h, (root) =>
          root
            .attr(
              `data-${tag}-kind`,
              model.active ? (h.props.attrs?.kind ?? "outer") : undefined,
            )
            .attr(`data-${tag}-flag`, model.active ? "" : undefined)
            .style(
              model.active
                ? {
                    [`--${tag}-gap`]: "12px",
                    [`--${tag}-override`]: "4px",
                    color: "red",
                  }
                : {},
            )
            .children(
              h.button.class("toggle").on("click", MarkMsg.Toggle()).children("Toggle"),
              renderSource(h, h.props.children ?? []),
            ),
        ),
    });

  const outerTag = `lf-mark-outer-${++tags}`;
  const innerTag = `lf-mark-inner-${++tags}`;
  registerWidget(outerTag, makeHostMarker(outerTag));
  registerWidget(innerTag, makeHostMarker(innerTag));

  const mounted = mountMarkup(
    `<${outerTag} id="m-outer" kind="outer" style="margin-block: 8px; color: blue; --${outerTag}-override: 20px"><${innerTag} id="m-inner" kind="inner"><p id="authored-child">Hello</p></${innerTag}></${outerTag}>`,
  );
  try {
    await settled();
    const outer = mounted.host.querySelector("#m-outer");
    const inner = mounted.host.querySelector("#m-inner");
    const child = mounted.host.querySelector("#authored-child");
    assert.ok(outer && inner && child);
    assert.equal(child.parentElement, inner);
    assert.equal(inner.parentElement, outer);

    // The outer widget's marks and style stand on its element; where the author's inline
    // style names the same property, the author's declaration wins.
    assert.equal(outer.getAttribute(`data-${outerTag}-kind`), "outer");
    assert.equal(outer.getAttribute(`data-${outerTag}-flag`), "");
    assert.equal(outer.style.getPropertyValue(`--${outerTag}-gap`), "12px");
    assert.equal(outer.style.getPropertyValue(`--${outerTag}-override`).trim(), "20px");
    assert.equal(outer.style.getPropertyValue("color").trim(), "blue");
    assert.equal(outer.style.getPropertyValue("margin-block").trim(), "8px");

    // The nested widget's marks stand on its own element.
    assert.equal(inner.getAttribute(`data-${innerTag}-kind`), "inner");
    assert.equal(inner.style.getPropertyValue(`--${innerTag}-gap`), "12px");
    assert.equal(outer.hasAttribute(`data-${innerTag}-kind`), false);

    // Marks the widget stops drawing leave its element, and the author's style stays.
    outer.querySelector(":scope > button.toggle").click();
    await settled();
    assert.equal(outer.hasAttribute(`data-${outerTag}-kind`), false);
    assert.equal(outer.hasAttribute(`data-${outerTag}-flag`), false);
    assert.equal(outer.style.getPropertyValue(`--${outerTag}-gap`), "");
    assert.equal(outer.style.getPropertyValue("margin-block").trim(), "8px");
    assert.equal(outer.style.getPropertyValue("color").trim(), "blue");
    assert.equal(inner.getAttribute(`data-${innerTag}-kind`), "inner");
  } finally {
    mounted.close();
  }
});

test("reveal waits for a seated widget's Tell busy mounted on beforematch and leaves authored details synchronous", async () => {
  const finish = Promise.withResolvers();
  const RevealMsg = UiSchema.TaggedEnum({ Matched: {}, Done: {} });
  const Finish = Command.make("RevealBusy.finish", {}, () =>
    Effect.promise(() => finish.promise).pipe(Effect.as(RevealMsg.Done())),
  );
  const OnMatch = Mount.makeStream("RevealBusy.beforematch", { args: {} }, (node) =>
    listenEvents((send, signal) => {
      node.addEventListener("beforematch", () => send(RevealMsg.Matched()), { signal });
    }),
  );
  const RevealBusy = Html.component({
    name: "RevealBusy",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({ busy: Schema.Boolean }),
    message: RevealMsg,
  }).make({
    init: () => ({ busy: false }),
    update: {
      Matched: ($) => $.evolve({ busy: true }).run(Finish.make()),
      Done: ($) => $.evolve({ busy: false }),
    },
    view: (h, model) =>
      renderHost(h, (root) =>
        root
          .onMount(OnMatch({}))
          .children(
            model.busy ? Tell(h, { props: { busy: true } }) : null,
            h.div
              .id("folded-box")
              .attr("hidden", "until-found")
              .children(h.p.id("folded-target").children("Hidden note")),
            renderSource(h, h.props.children ?? []),
          ),
      ),
  });

  const tag = `lf-reveal-busy-${++tags}`;
  registerWidget(tag, RevealBusy);
  const mounted = mountMarkup(
    `<${tag} id="reveal-host"><details id="authored-fold"><summary>More</summary><p id="authored-inside">Body</p></details></${tag}>`,
  );
  try {
    await whenApplicationPresented();

    // Plain authored `<details>` inside a widget host reveals synchronously.
    const authoredReveal = reveal(
      mounted.host.querySelector("#authored-inside"),
      () => true,
    );
    assert.equal(authoredReveal.pending, false);
    assert.equal(mounted.host.querySelector("#authored-fold")?.open, true);

    // A `beforematch` that mounts a busy `Tell` in a widget without `outputs` holds
    // `reveal().ready` until it clears.
    const matchReveal = reveal(
      mounted.host.querySelector("#folded-target"),
      () => true,
    );
    assert.equal(matchReveal.pending, true);
    let settledReady = false;
    void matchReveal.ready.then(() => {
      settledReady = true;
    });
    await settled();
    const hostEl = mounted.host.querySelector("#reveal-host");
    assert.equal(hostEl?.getAttribute("aria-busy"), "true");
    assert.equal(settledReady, false);

    finish.resolve(undefined);
    await matchReveal.ready;
    assert.equal(settledReady, true);
    assert.equal(hostEl?.hasAttribute("aria-busy"), false);
  } finally {
    finish.resolve(undefined);
    mounted.close();
  }
});

test("Draft UiAtom family reads, sets, clears, discards, and registers scoped editors reactively", async () => {
  const { captureDraftEditing } = await import("/runtime/records/draft-editors.js");
  const { keepDiscardsWith } = await import("/runtime/records/draft-delivery.js");
  /** @type {Array<{ ctx: string, text: string, payload: unknown }>} */
  const discarded = [];
  keepDiscardsWith((entry) => discarded.push(entry));
  const Msg = UiSchema.TaggedEnum({
    Save: { text: Schema.String },
    SavePayload: { text: Schema.String, tag: Schema.String },
    Clear: {},
    Discard: {},
  });
  const RegisterInput = Mount.make(
    "DraftTest.register",
    { args: { id: Schema.String } },
    (input, { id }) =>
      Draft.register({ id, verb: "note" }, { input }).pipe(Effect.as(Component.noop)),
  );
  const DraftWidget = Html.component({
    name: "DraftTestWidget",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Msg,
    reads: {
      saved: {
        provider: Draft,
        select: (_model, props) => ({ id: props.id ?? "", verb: "note" }),
      },
    },
  }).make({
    init: () => null,
    update: {
      Save: ($, { text }) =>
        $.run(Draft.set({ id: $.props.id ?? "", verb: "note" }, text)),
      SavePayload: ($, { text, tag }) =>
        $.run(
          Draft.set({ id: $.props.id ?? "", verb: "note" }, { text, payload: { tag } }),
        ),
      Clear: ($) => $.run(Draft.set({ id: $.props.id ?? "", verb: "note" }, null)),
      Discard: ($) => $.run(Draft.discard({ id: $.props.id ?? "", verb: "note" })),
    },
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.p.class("shown").children(h.reads.saved?.text ?? ""),
          h.p.class("tag").children(String(h.reads.saved?.payload?.tag ?? "")),
          h.textarea.class("editor").onMount(RegisterInput({ id: h.props.id ?? "" })),
          h.button.class("save").on("click", Msg.Save({ text: "hello" })),
          h.button
            .class("save-payload")
            .on("click", Msg.SavePayload({ text: "with meta", tag: "v1" })),
          h.button.class("clear").on("click", Msg.Clear()),
          h.button.class("discard").on("click", Msg.Discard()),
        ),
      ),
  });

  const tag = registerWidget(`lf-draft-atom-${++tags}`, DraftWidget, {
    decl: { verbs: { note: { record: { kind: "body" } } } },
  });
  const id = `draft-atom-${tags}`;
  const mounted = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  const key = { id, verb: "note" };
  try {
    await whenApplicationPresented();
    await settled();
    const el = () => mounted.host.querySelector(tag);
    const editor = /** @type {HTMLTextAreaElement} */ (el().querySelector(".editor"));
    assert.equal(captureDraftEditing(editor)?.context, `widget:note:${id}`);

    // Saving words via Draft.set updates the component reactively.
    el().querySelector(".save").click();
    await settled();
    assert.equal(el().querySelector(".shown")?.textContent, "hello");

    // Saving structured payload preserves payload alongside words.
    el().querySelector(".save-payload").click();
    await settled();
    assert.equal(el().querySelector(".shown")?.textContent, "with meta");
    assert.equal(el().querySelector(".tag")?.textContent, "v1");

    // Draft.discard hands the words to Undo (unlike clear via null).
    el().querySelector(".discard").click();
    await settled();
    assert.equal(el().querySelector(".shown")?.textContent, "");
    assert.deepEqual(
      discarded.map(({ ctx, text, payload }) => ({ ctx, text, payload })),
      [{ ctx: `widget:note:${id}`, text: "with meta", payload: { tag: "v1" } }],
    );

    // Clearing via Draft.set(..., null) removes it without handing to Undo.
    el().querySelector(".save").click();
    await settled();
    assert.equal(el().querySelector(".shown")?.textContent, "hello");
    el().querySelector(".clear").click();
    await settled();
    assert.equal(el().querySelector(".shown")?.textContent, "");
    assert.equal(discarded.length, 1);

    // Unmounting releases Draft.register's scoped registration.
    mounted.close();
    assert.equal(captureDraftEditing(editor), null);
  } finally {
    keepDiscardsWith(() => {});
    documentRuntime.registry.set(Draft.family(key), null);
    mounted.close();
  }
});

test("Focus and HtmlCommand.scrollIntoView place focus by ref or selector, honor cause, and skip hidden targets", async () => {
  const { onLocationChange } = await import("/runtime/dom/focus.js");
  const Box = Html.ref("FocusTest.box", "div");
  const Target = Html.ref("FocusTest.target", "button");
  const Hidden = Html.ref("FocusTest.hidden", "button");
  const Msg = UiSchema.TaggedEnum({
    MoveDirect: {},
    ReturnSelector: {},
    RevealHidden: {},
  });
  const FocusWidget = Html.component({
    name: "FocusTestWidget",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Msg,
  }).make({
    init: () => null,
    update: {
      MoveDirect: ($) =>
        $.run(
          Focus.make({ ref: Target, cause: "move" }),
          HtmlCommand.scrollIntoView(Target, () => Component.noop, {
            block: "nearest",
          }),
        ),
      ReturnSelector: ($) =>
        $.run(Focus.make({ ref: Box, selector: ".inner", cause: "return" })),
      RevealHidden: ($) =>
        $.run(
          HtmlCommand.scrollIntoView(Hidden, () => Component.noop, {
            block: "nearest",
          }),
        ),
    },
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.div
            .ref(Box)
            .children(
              h.button.class("inner").attr("type", "button").children("Inner"),
              h.button
                .ref(Target)
                .class("target")
                .attr("type", "button")
                .children("Target"),
              h.button
                .ref(Hidden)
                .class("hidden-target")
                .attr("type", "button")
                .style({ display: "none" })
                .children("Hidden"),
              h.button.class("go-move").on("click", Msg.MoveDirect()),
              h.button.class("go-return").on("click", Msg.ReturnSelector()),
              h.button.class("go-hidden").on("click", Msg.RevealHidden()),
            ),
        ),
      ),
  });

  const tag = registerWidget(`lf-focus-cmd-${++tags}`, FocusWidget);
  const mounted = mountMarkup(`<${tag} id="focus-cmd-${tags}"></${tag}>`);
  /** @type {Array<{ node: Element | null, cause: string }>} */
  const moves = [];
  const stop = onLocationChange((node, cause) => moves.push({ node, cause }));
  try {
    await whenApplicationPresented();
    await settled();
    const el = mounted.host.querySelector(tag);
    el.querySelector(".go-move").click();
    await settled();
    assert.equal(document.activeElement, el.querySelector(".target"));
    assert.equal(moves.at(-1)?.cause, "move");

    // Revealing a display:none ref skips landing scroll instead of scrolling to (0,0).
    const hidden = /** @type {HTMLElement} */ (el.querySelector(".hidden-target"));
    let readHiddenRect = false;
    hidden.getBoundingClientRect = () => {
      readHiddenRect = true;
      return new DOMRect(0, 0, 0, 0);
    };
    el.querySelector(".go-hidden").click();
    await settled();
    assert.equal(readHiddenRect, false);

    el.querySelector(".go-return").click();
    await settled();
    assert.equal(document.activeElement, el.querySelector(".inner"));
    assert.equal(moves.at(-1)?.cause, "return");
  } finally {
    stop();
    mounted.close();
  }
});

test("a press answers a single-choice question before the log admits it, while multiple choice waits for Done", async () => {
  const { registry } = servedGestureCases();
  const optionsDecl = registry["lf-options"];
  registerWidget("lf-options", Options, {
    decl: optionsDecl,
  });
  Object.assign(registrySnapshot, {
    "lf-group": registry["lf-group"] ?? {},
    "lf-option": registry["lf-option"] ?? {},
  });
  adoptRegistry(snapshotRegistry());

  /** @type {Array<{ event: any, answer: Promise<any>, resolve: (v: any) => void }>} */
  const sent = [];
  const send = (event) => {
    const attempt = event.attempt ?? `opt-attempt-${sent.length + 1}`;
    const full = { ...event, attempt };
    applicationState.enqueue(full, "now");
    const deferred = Promise.withResolvers();
    const record = { event: full, answer: deferred.promise, resolve: deferred.resolve };
    sent.push(record);
    return record;
  };
  const post = (event) => send(event).answer;
  const undoService = answering(makeUndo, { send, post }, boot.context);
  const dispatchLayer = commandDispatchLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Sending, /** @type {any} */ ({ send, post })),
        Layer.succeed(Undo, undoService),
      ),
    ),
  );

  const markup =
    `<lf-group id="release-decision" label="Ship this release?">` +
    `<h1 id="release-decision-h">Ship this release?</h1>` +
    `<lf-options id="release-options">` +
    `<lf-option id="release-ship">Ship it</lf-option>` +
    `<lf-option id="release-hold">Hold it</lf-option>` +
    `</lf-options></lf-group>` +
    `<lf-options id="extras" multiple>` +
    `<lf-option id="extra-chat" selected>Chat</lf-option>` +
    `<lf-option id="extra-email">Email</lf-option>` +
    `</lf-options>`;
  const stage = document.createElement("div");
  stage.innerHTML = markup;
  const { questions: sampleQuestions } = servedReading("work lists on both sides")
    .browser.views["1"];
  const baseQuestion = sampleQuestions.find((q) => q.source.kind === "widget");
  const questions = [
    {
      ...baseQuestion,
      id: "widget:release-options",
      source: { ...baseQuestion.source, id: "release-options" },
      prompt: { text: "Ship this release?", target: "release-decision" },
    },
    {
      ...baseQuestion,
      id: "widget:extras",
      source: { ...baseQuestion.source, id: "extras" },
      prompt: { text: "Which extras?", target: "extras" },
    },
  ];
  const doc = {
    ...applicationState.peek().document,
    registry: snapshotRegistry(),
    authored: stageAuthoredStates(stage),
    descriptors: stageWidgetDescriptors(stage, { kind: "page", revision: 1 }),
  };
  const nextTaken = () =>
    (stateTaken =
      Math.max(stateTaken, applicationState.peek().authoritative?.taken ?? 0) + 1);
  const throughSeq = Math.max(
    stateEntries.length,
    applicationState.peek().authoritative?.browser?.basis?.through_seq ?? 0,
  );
  assert.ok(
    applicationState.adopt(
      servedState({
        taken: nextTaken(),
        browser: {
          basis: { through_seq: throughSeq },
          views: { 1: { basis: { through_seq: throughSeq }, questions } },
        },
      }),
      doc,
    ),
  );
  const mounted = mountMarkup(markup, { layer: dispatchLayer });
  try {
    await whenApplicationPresented();
    await settled();
    const counts = () => {
      const work = readWork(readAtom);
      return {
        open: work.user.length,
        answered: work.all.filter((item) => item.answered).length,
      };
    };
    assert.deepEqual(counts(), { open: 2, answered: 0 });
    // Single-choice pick answers optimistically before the log admits it.
    const ship = /** @type {HTMLElement} */ (
      mounted.host.querySelector("#release-ship .lf-pick")
    );
    ship.click();
    await settled();
    assert.equal(sent.length, 1);
    assert.equal(ship.getAttribute("aria-checked"), "true");
    assert.deepEqual(counts(), { open: 1, answered: 1 });

    // Multiple-choice pre-selection and mark stay unanswered until Done dispatches choose.
    assert.equal(
      mounted.host.querySelector("#extra-chat .lf-pick")?.getAttribute("aria-checked"),
      "true",
    );
    /** @type {HTMLElement} */ (
      mounted.host.querySelector("#extra-email .lf-pick")
    ).click();
    await settled();
    assert.equal(sent.at(-1)?.event.verb, "mark");
    assert.deepEqual(counts(), { open: 1, answered: 1 });

    const doneBtn = [...mounted.host.querySelectorAll("#extras button")].find(
      (btn) => btn.textContent?.trim() === "Done",
    );
    assert.ok(doneBtn);
    /** @type {HTMLButtonElement} */ (doneBtn).click();
    await settled();
    assert.equal(sent.at(-1)?.event.verb, "choose");
    assert.deepEqual(counts(), { open: 0, answered: 2 });
  } finally {
    for (const entry of applicationState.peek().unresolved)
      applicationState.refuse(entry.event.attempt);
    mounted.close();
    applicationState.adopt(
      servedState({
        taken: nextTaken(),
        browser: {
          basis: { through_seq: throughSeq },
          views: { 1: { basis: { through_seq: throughSeq } } },
        },
      }),
      capturedDocument(),
    );
  }
});

test("captured widget controller handles refusal rollback, undeclared verbs, drifted ids, single-task undo, and sibling isolation", async () => {
  const ChooseMsg = UiSchema.TaggedEnum({
    Choose: {},
    Settled: { delivery: Schema.String },
  });
  let localDraws = 0;
  const Local = Html.component({
    name: "CapturedLocal",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({ delivery: Schema.String }),
    message: ChooseMsg,
  }).make({
    init: () => ({ delivery: "" }),
    update: {
      Choose: ($) =>
        $.evolve({ delivery: "pending" }).run(
          RecordAction.withAdmission({
            verb: "choose",
            detail: { value: "chosen" },
            summary: "Chose chosen",
          }).pipe(
            Command.map((answer) =>
              ChooseMsg.Settled({
                delivery: answer === "admitted" ? "accepted" : answer,
              }),
            ),
          ),
        ),
      Settled: ($, { delivery }) => $.evolve({ delivery }),
    },
    view: (h, model) => {
      localDraws += 1;
      const choose = /** @type {any} */ (h.props.state)?.choose;
      return renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.output.children(String(choose?.value ?? h.props.attrs?.choice ?? "idle")),
            h.span.class("delivery").children(model.delivery),
            h.button.class("choose").on("click", ChooseMsg.Choose()).children("Choose"),
          ),
        ),
      );
    },
  });
  const localTag = registerWidget(`lf-local-${++tags}`, Local, {
    decl: {
      verbs: {
        choose: {
          unit: "widget",
          record: { kind: "value", attr: "choice" },
        },
      },
    },
  });
  const otherTag = registerWidget(`lf-sibling-${++tags}`, Verdict, {
    decl: { verbs: { decide: DECIDE_SPEC } },
  });

  /** @type {Array<{ event: any, answer: Promise<any>, resolve: (v: any) => void }>} */
  const sent = [];
  const send = (event) => {
    const attempt = event.attempt ?? `ctrl-${sent.length + 1}`;
    const full = { ...event, attempt };
    applicationState.enqueue(full, "now");
    const deferred = Promise.withResolvers();
    const record = { event: full, answer: deferred.promise, resolve: deferred.resolve };
    sent.push(record);
    return record;
  };
  const post = (event) => send(event).answer;
  const undoService = answering(makeUndo, { send, post }, boot.context);
  const dispatchLayer = commandDispatchLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Sending, /** @type {any} */ ({ send, post })),
        Layer.succeed(Undo, undoService),
      ),
    ),
  );
  const dispatchScope = openLayer(dispatchLayer, boot.context);
  const dispatchWidget = (owner, command) => {
    const descriptor = widgetDescriptorFor({ id: owner.id, tag: owner.localName });
    const delivery = dispatchScope
      .get(CommandDispatch)
      .dispatchWidget(descriptor, command);
    return delivery && { reading: readWidget(owner), delivery };
  };

  const localId = `page-local-${tags}`;
  const otherId = `other-${tags}`;
  const markup =
    `<${localTag} id="${localId}" choice="idle"></${localTag}>` +
    `<${otherTag} id="${otherId}"></${otherTag}>`;
  const stage = document.createElement("div");
  stage.innerHTML = markup;
  const doc = {
    ...applicationState.peek().document,
    registry: snapshotRegistry(),
    authored: stageAuthoredStates(stage),
    descriptors: stageWidgetDescriptors(stage, { kind: "page", revision: 1 }),
  };
  let seq =
    Math.max(
      stateEntries.length,
      applicationState.peek().authoritative?.browser?.basis?.through_seq ?? 0,
    ) + 1;
  assert.ok(
    applicationState.adopt(
      servedState({
        taken: ++stateTaken,
        browser: {
          basis: { through_seq: seq },
          views: { 1: { basis: { through_seq: seq } } },
        },
      }),
      doc,
    ),
  );
  const mounted = mountMarkup(markup, {
    layer: Layer.succeedContext(dispatchScope.context),
  });

  const admit = (record) => {
    seq += 1;
    const ev = {
      ...record.event,
      id: `admitted-${seq}`,
      seq,
      ts: "2026-12-01T00:00:00Z",
    };
    const spec =
      ev.kind === "action"
        ? doc.descriptors.get(ev.widget)?.declaration?.verbs?.[ev.verb]
        : null;
    const entries = spec
      ? [
          {
            event: ev,
            coordinate: [ev.widget, ev.widget, ev.verb],
            spec,
            scope: "page",
            value: ev.detail?.value ?? ev.verb,
            invalidated: [],
            rank: null,
            in_force: true,
          },
        ]
      : [];
    assert.ok(
      applicationState.adopt(
        servedState({
          taken: ++stateTaken,
          events: [ev],
          browser: {
            basis: { through_seq: seq },
            views: {
              1: {
                basis: { through_seq: seq },
                undo: [{ event: ev, newest: true }],
                document: {
                  projection: {
                    entries,
                  },
                },
              },
            },
          },
        }),
        doc,
      ),
    );
    record.resolve(ev);
    return ev;
  };

  try {
    await whenApplicationPresented();
    await settled();
    const local = /** @type {HTMLElement} */ (mounted.host.querySelector(localTag));
    const other = /** @type {HTMLElement} */ (mounted.host.querySelector(otherTag));
    const chooseBtn = /** @type {HTMLButtonElement} */ (local.querySelector(".choose"));

    // 1. Refused action rolls back to initial value and reports delivery refused.
    chooseBtn.click();
    await settled();
    assert.equal(shown(local), "chosen");
    assert.equal(local.querySelector(".delivery")?.textContent, "pending");
    applicationState.refuse(sent.at(-1).event.attempt);
    sent.at(-1).resolve(null);
    await settled();
    assert.equal(shown(local), "idle");
    assert.equal(local.querySelector(".delivery")?.textContent, "refused");

    // 2. Invalid undo target sends nothing; undeclared verb throws.
    assert.equal(
      dispatchWidget(local, { kind: "undo", target: "not-a-candidate" }),
      null,
    );
    assert.throws(
      () => dispatchWidget(local, { kind: "action", verb: "chose" }),
      /cannot dispatch "chose"/,
    );

    // 3. Admitted action stands; drifted id throws on readWidget.
    chooseBtn.click();
    await settled();
    admit(sent.at(-1));
    await settled();
    assert.equal(shown(local), "chosen");
    assert.equal(local.querySelector(".delivery")?.textContent, "accepted");
    local.id = "drifted-local";
    assert.throws(() => readWidget(local), /has no captured widget descriptor/);
    local.id = localId;

    // 4. Undo draws in its own task, sends once, and a refusal restores "chosen".
    const [target] = readWidget(local).actions.choose.undo.map((c) => c.id);
    const beforeUndos = sent.length;
    const firstUndo = dispatchWidget(local, { kind: "undo", target });
    const secondUndo = dispatchWidget(local, { kind: "undo", target });
    assert.equal(firstUndo?.reading.state.choose.value, "idle");
    assert.equal(secondUndo, null);
    assert.equal(sent.length, beforeUndos + 1);
    applicationState.refuse(sent.at(-1).event.attempt);
    sent.at(-1).resolve(null);
    await settled();
    assert.equal(shown(local), "chosen");

    // 5. Another widget's action draws nothing on `local`.
    const drawsBefore = localDraws;
    /** @type {HTMLButtonElement} */ (other.querySelector("button")).click();
    await settled();
    assert.equal(shown(other), "ship");
    assert.equal(localDraws, drawsBefore);
    assert.equal(shown(local), "chosen");
  } finally {
    for (const entry of applicationState.peek().unresolved)
      applicationState.refuse(entry.event.attempt);
    mounted.close();
    await dispatchScope.close();
    applicationState.adopt(
      servedState({
        taken: ++stateTaken,
        browser: {
          basis: { through_seq: seq },
          views: { 1: { basis: { through_seq: seq } } },
        },
      }),
      capturedDocument(),
    );
  }
});

test("a light widget owns its PendingTaskEvent region, gives up work on leave, and draws missed state on return", async () => {
  let draws = 0;
  const Tracked = Html.component({
    name: "TrackedLightLifetime",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      draws += 1;
      return renderHost(h, (root) =>
        root.children(
          h.div.children(
            h.output.children(
              String(/** @type {any} */ (h.props.state)?.decide?.value ?? "idle"),
            ),
            h.button.class("inside").children("Inside"),
          ),
        ),
      );
    },
  });
  const tag = registerWidget(`lf-life-${++tags}`, Tracked, {
    decl: { verbs: { decide: DECIDE_SPEC } },
  });
  const id = `life-${tags}`;
  const mounted = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    const el = /** @type {HTMLElement} */ (mounted.host.querySelector(tag));
    const btn = /** @type {HTMLButtonElement} */ (el.querySelector(".inside"));
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    btn.dispatchEvent(new PendingTaskEvent(first.promise));
    btn.dispatchEvent(new PendingTaskEvent(second.promise));
    assert.deepEqual(readApplicationPresentation().pending, [
      `widget:${id}:render:task`,
    ]);
    first.resolve();
    await settled();
    assert.equal(applicationPresented(), false);
    second.resolve();
    await whenApplicationPresented();

    // Leaving gives up pending work and draws missed state on return.
    const held = Promise.withResolvers();
    btn.dispatchEvent(new PendingTaskEvent(held.promise));
    assert.equal(applicationPresented(), false);
    const parent = /** @type {Element} */ (el.parentElement);
    const drawsBeforeLeave = draws;
    el.remove();
    await whenApplicationPresented();
    assert.equal(draws, drawsBeforeLeave);
    assert.deepEqual(readApplicationPresentation().pending, []);

    authoredWidgets.set(id, {
      tag,
      specs: new Map([["decide", DECIDE_SPEC]]),
      positions: {},
      state: { decide: { action: null, value: null, detail: {} } },
    });
    const nextSeq =
      Math.max(
        stateEntries.length,
        applicationState.peek().authoritative?.browser?.basis?.through_seq ?? 0,
      ) + 1;
    const ev = {
      kind: "action",
      widget: id,
      verb: "decide",
      detail: { value: "chosen", outcome: "chosen" },
      revision: 1,
      attempt: `life-${nextSeq}`,
      id: `ew-life-${nextSeq}`,
      seq: nextSeq,
    };
    assert.ok(
      applicationState.adopt(
        servedState({
          taken: ++stateTaken,
          events: [ev],
          browser: {
            basis: { through_seq: nextSeq },
            views: {
              1: {
                basis: { through_seq: nextSeq },
                document: {
                  projection: {
                    entries: [
                      {
                        event: ev,
                        coordinate: [id, id, "decide"],
                        spec: DECIDE_SPEC,
                        scope: "page",
                        value: "chosen",
                        invalidated: [],
                        rank: null,
                        in_force: true,
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
        capturedDocument(),
      ),
    );
    await settled();
    parent.append(el);
    await whenApplicationPresented();
    assert.equal(shown(el), "chosen");
    held.resolve();

    // Leaving and returning with nothing changed draws nothing.
    const drawsBeforeNoop = draws;
    el.remove();
    await settled();
    parent.append(el);
    await settled();
    assert.equal(draws, drawsBeforeNoop);
  } finally {
    mounted.close();
  }
});

test("Leaf delivers a button's command and a widget's Invoke, on repeated clicks and without replaying across Show trips", async () => {
  const CmdMsg = UiSchema.TaggedEnum({
    Invoked: {
      id: Schema.Number,
      command: Schema.String,
      value: Schema.String,
      label: Schema.String,
    },
    Asked: { id: Schema.Number, key: Schema.String },
    Answered: {},
  });
  /** @type {Array<{ id: number, command: string, value: string, label: string }>} */
  const received = [];
  const Invoker = Html.component({
    name: "LeafInvoker",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      pending: Schema.NullOr(Schema.Struct({ id: Schema.Number, key: Schema.String })),
      shown: Schema.NullOr(
        Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
      ),
    }),
    message: CmdMsg,
    reads: {
      leaf: {
        provider: Leaf,
        optional: true,
        onChange: (ask) => {
          if (ask?._tag === "Invoke")
            return CmdMsg.Invoked({
              id: ask.id,
              command: ask.command,
              value: ask.value,
              label: ask.label,
            });
          if (ask?._tag === "Show") return CmdMsg.Asked({ id: ask.id, key: ask.key });
          return undefined;
        },
        report: (model) => ({ shown: model.shown }),
      },
    },
  }).make({
    init: () => ({ pending: null, shown: null }),
    update: {
      Invoked: ($, msg) => {
        received.push({
          id: msg.id,
          command: msg.command,
          value: msg.value,
          label: msg.label,
        });
        return $;
      },
      Asked: ($, { id, key }) => $.evolve({ pending: () => ({ id, key }) }),
      Answered: ($) => {
        const pending = $.model.pending;
        if (!pending) return $;
        return $.evolve({
          pending: () => null,
          shown: () => ({ id: pending.id, at: pending.key }),
        });
      },
    },
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          h.button.class("answer").on("click", CmdMsg.Answered()).children("Answer"),
        ),
      ),
  });

  const tag = registerWidget(`lf-effect-${++tags}`, Invoker);
  const id = `invoker-${tags}`;
  const AskMsg = UiSchema.TaggedEnum({ Pressed: {} });
  const Asker = Html.component({
    name: "LeafAsker",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: AskMsg,
  }).make({
    init: () => null,
    update: {
      Pressed: ($) =>
        $.run(Invoke.make({ to: id, command: "--pick", value: "cam", label: "Moved" })),
    },
    view: (h) =>
      renderHost(h, (root) =>
        root.children(h.button.on("click", AskMsg.Pressed()).children("Ask")),
      ),
  });
  const askerTag = registerWidget(`lf-effect-${tags}-asker`, Asker);
  const mounted = mountMarkup(
    `<${tag} id="${id}"></${tag}><${askerTag} id="asker-${tags}"></${askerTag}>` +
      `<button id="btn-${tags}" type="button" commandfor="${id}" command="--toggle" value="ada">  Ada Lovelace  </button>` +
      `<span id="src-${tags}" value="raw">  Raw label  </span>`,
  );
  const dispatchCommand = (
    /** @type {Element} */ target,
    /** @type {string} */ command,
    /** @type {Element | null} */ source,
  ) => {
    target.dispatchEvent(Object.assign(new Event("command"), { command, source }));
  };
  try {
    await whenApplicationPresented();
    await settled();
    const host = /** @type {HTMLElement} */ (mounted.host.querySelector(tag));
    const button = /** @type {HTMLButtonElement} */ (
      mounted.host.querySelector(`#btn-${tags}`)
    );
    const span = /** @type {HTMLElement} */ (
      mounted.host.querySelector(`#src-${tags}`)
    );

    // Repeated invocations in the same task and across tasks both deliver in order.
    dispatchCommand(host, "--toggle", button);
    dispatchCommand(host, "--toggle", button);
    await settled();
    assert.equal(received.length, 2);
    assert.deepEqual(
      received.map(({ command, value, label }) => ({ command, value, label })),
      [
        { command: "--toggle", value: "ada", label: "Ada Lovelace" },
        { command: "--toggle", value: "ada", label: "Ada Lovelace" },
      ],
    );
    assert.ok(received[1].id > received[0].id);

    // Non-button source reads its `value` attribute.
    dispatchCommand(host, "--pick", span);
    await settled();
    assert.equal(received.length, 3);
    assert.deepEqual(
      {
        command: received[2].command,
        value: received[2].value,
        label: received[2].label,
      },
      { command: "--pick", value: "raw", label: "Raw label" },
    );

    // Another widget asks in code.
    const ask = mounted.host.querySelector(`${askerTag} button`);
    /** @type {HTMLButtonElement} */ (ask).click();
    await settled();
    const asked = received.pop();
    assert.deepEqual(
      { command: asked?.command, value: asked?.value, label: asked?.label },
      { command: "--pick", value: "cam", label: "Moved" },
    );
    assert.equal(received.length, 3);

    // A command sent while a Show trip is open waits and delivers once the trip settles,
    // without replaying earlier invocations.
    const trip = askWidget({ id, scope: PAGE_OUTPUT_SCOPE }, "row-1");
    await settled();
    dispatchCommand(host, "--toggle", button);
    await settled();
    assert.equal(received.length, 3);
    /** @type {HTMLButtonElement} */ (host.querySelector(".answer")).click();
    assert.equal(await trip, "row-1");
    await settled();
    assert.equal(received.length, 4);
    assert.ok(received[3].id > received[2].id);
  } finally {
    mounted.close();
  }
});

test("Tell reports view-derived outputs from view", async () => {
  const derived = createStateAtom("alpha");
  const ViewTeller = Html.component({
    name: "ViewTeller",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      derived: shared(derived, "tell-view-derived"),
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) =>
        root.children(
          Tell(h, {
            key: "status",
            props: { outputs: { note: h.reads.derived } },
          }),
        ),
      ),
  });

  const tag = registerWidget(`lf-effect-${++tags}`, ViewTeller, {
    decl: { outputs: { note: { contract: "note/v1" } } },
  });
  const id = `view-teller-${tags}`;
  const mounted = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    assert.equal(
      readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id)?.outputs.note,
      "alpha",
    );

    derived.set("beta");
    await settled();
    assert.equal(
      readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id)?.outputs.note,
      "beta",
    );

    mounted.close();
    await settled();
    assert.equal(readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id), null);
  } finally {
    mounted.close();
  }
});

test("visual widget reporting shown on Leaf satisfies drawsAbsentParts and receives Show even for visible parts", async () => {
  const { revealAddressed } = await import("/runtime/readings/anchor-resolution.js");
  const { drawsAbsentParts, visualPart } =
    await import("/runtime/state/visual-parts.js");
  /** @type {string[]} */
  const asked = [];
  const Msg = UiSchema.TaggedEnum({
    Asked: { id: Schema.Number, key: Schema.String },
  });
  const Visual = Html.component({
    name: "LeafVisualReveal",
    props: Schema.Struct(widgetProps),
    model: Schema.Struct({
      active: Schema.String,
      shown: Schema.NullOr(
        Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
      ),
    }),
    message: Msg,
    reads: {
      leaf: {
        provider: Leaf,
        optional: true,
        onChange: (ask) =>
          ask?._tag === "Show" ? Msg.Asked({ id: ask.id, key: ask.key }) : undefined,
        report: (model) => ({ shown: model.shown }),
      },
    },
  }).make({
    init: () => ({ active: "frame:1", shown: null }),
    update: {
      Asked: ($, { id, key }) => {
        asked.push(key);
        const valid = key === "frame:1" || key === "frame:2";
        return $.evolve({
          active: valid ? key : $.model.active,
          shown: () => ({ id, at: valid ? key : null }),
        });
      },
    },
    view: (h, model) =>
      renderHost(h, (root) =>
        root.children(h.span.attr("data-lf-part", model.active).children(model.active)),
      ),
  });

  const tag = registerWidget(`lf-effect-${++tags}`, Visual, {
    decl: { visual: { prefixes: ["frame:"] } },
  });
  const id = `visual-reveal-${tags}`;
  const mounted = mountMarkup(`<${tag} id="${id}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mounted.host.querySelector(tag));
    assert.equal(drawsAbsentParts(el), true);

    // Asking for an already-visible part still reaches Leaf Show (e.g. pausing playback).
    await revealAddressed(el, { id, scope: PAGE_OUTPUT_SCOPE }, "frame:1", () => true);
    assert.deepEqual(asked, ["frame:1"]);

    // Asking for an absent part waits for Leaf Show and draws it into DOM.
    assert.equal(visualPart(el, "frame:2"), null);
    await revealAddressed(el, { id, scope: PAGE_OUTPUT_SCOPE }, "frame:2", () => true);
    assert.deepEqual(asked, ["frame:1", "frame:2"]);
    assert.equal(visualPart(el, "frame:2")?.id, "frame:2");
  } finally {
    mounted.close();
  }
});

test("Work UiAtom provides eager page work readings and updates reactively under reads", async () => {
  const { Work } = await import("/runtime/leaf.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { servedState, servedWorkListRow } = await import("../served.mjs");
  const seen = [];
  const WorkWatcher = Html.component({
    name: "WorkAtomWatcher",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
    reads: { work: Work },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const reading = h.reads.work;
      seen.push({
        phase: reading.phase,
        all: reading.all.length,
        unanswered: reading.unanswered.length,
        user: reading.user.length,
        byIdSize: reading.byId.size,
        tasks: reading.work.tasks.length,
      });
      return renderHost(h, (root) =>
        root.children(h.span.children(`${reading.phase}:${reading.work.tasks.length}`)),
      );
    },
  });

  const tag = registerWidget(`lf-effect-${++tags}`, WorkWatcher);
  const mounted = mountMarkup(`<${tag} id="work-atom-${tags}"></${tag}>`);
  try {
    await whenApplicationPresented();
    await settled();
    const el = /** @type {HTMLElement} */ (mounted.host.querySelector(tag));
    assert.ok(seen.length >= 1);

    const task = {
      id: "task:work-atom-1",
      source: { kind: "task", id: "work-atom-1", subject: { kind: "page" } },
      thread: null,
      message: null,
      prompt: { text: "Check build", target: null },
      answer: null,
      end: null,
      next_actor: "agent",
      state: "running",
      reason: null,
      outcome: null,
      answered: false,
      start: { text: "Running build", ts: "2026-12-02T12:00:00Z", session: null },
      ts: "2026-12-02T12:00:00Z",
    };
    const nextSeq =
      (applicationState.peek().authoritative?.browser?.basis?.through_seq ?? 0) + 1;
    const next = servedState({
      taken: ++stateTaken,
      activity: { presence: "live" },
      browser: {
        basis: { through_seq: nextSeq },
        views: { 1: { basis: { through_seq: nextSeq } } },
      },
    });
    next.browser.views[1].tasks = [task];
    next.browser.views[1].work_lists.tasks = [
      servedWorkListRow(task, { kind: "task", owner: "agent" }),
    ];
    applicationState.identify(1);
    applicationState.adopt(next);
    await settled();
    assert.equal(el.textContent, "ready:1");
    assert.equal(seen.at(-1)?.tasks, 1);
    assert.equal(seen.at(-1)?.all, 1);
    assert.equal(seen.at(-1)?.byIdSize, 1);
  } finally {
    const clearSeq =
      (applicationState.peek().authoritative?.browser?.basis?.through_seq ?? 0) + 1;
    applicationState.adopt(
      servedState({
        taken: ++stateTaken,
        browser: {
          basis: { through_seq: clearSeq },
          views: { 1: { basis: { through_seq: clearSeq } } },
        },
      }),
    );
    mounted.close();
  }
});
