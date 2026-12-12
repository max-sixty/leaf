import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept } from "/runtime/effect-widget.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { EMPTY_SOURCE, pageSourceAtom } from "/runtime/state/page-source.js";
import { servedObligationRow, servedState } from "../served.mjs";
import { Dial, DialObligations, Reading } from "../../packages/detail/widgets/dial.js";
import "../../packages/detail/widgets/lf-dial.js";

const readyObligations = {
  phase: "ready",
  signature: "",
  openAwaitingIds: [],
  openAwaitingKeys: [],
};

const finishMeasurement = (story) => {
  story.shared(DialObligations, readyObligations);
  const [{ command }] = story.pending;
  assert.equal(command.name, "MeasureDialPage");
  const sizes = { skim: 0, read: 0, all: 0, bars: { skim: [], read: [], all: [] } };
  story.resolve(command, { _tag: "Measured", sizes });
  assert.deepEqual(story.model.sizes, sizes);
};

// The tab keeps `depth` via `Kept.set`.
test("a new depth turns the page and is kept in the tab, while refolding only turns", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Dial, { id: "dial", kept: { depth: "skim" } });
    assert.equal(story.model.depth, "skim");
    finishMeasurement(story);

    for (const depth of ["read", "skim"]) {
      const previous = story.model.depth;
      story.send({ _tag: "Chosen", depth });
      const [turn] = story.pending.map(({ command }) => command);
      assert.equal(story.model.depth, previous);
      assert.equal(turn.name, "PrepareDialTurn");
      assert.deepEqual(turn.args, { depth });
      story.resolve(turn, { _tag: "Turned", depth });
      assert.equal(story.model.depth, depth);
      const keepDepth = Kept.set(
        { tag: "lf-dial", id: "dial", name: "depth", scope: undefined },
        depth,
      );
      story.expectExact(keepDepth).resolve(keepDepth, Component.noop);
      story.expectNone();
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    assert.deepEqual(story.model.openGaps, []);
    story.resolve(story.pending[0].command, { _tag: "GapOpened", gap: "report:0" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    const [refold] = story.pending;
    assert.equal(refold.command.name, "PrepareDialTurn");
    assert.equal(refold.command.args.depth, "skim");
    story.resolve(refold.command, { _tag: "Turned", depth: "skim" });
    const keepSkim = Kept.set(
      { tag: "lf-dial", id: "dial", name: "depth", scope: undefined },
      "skim",
    );
    story.expectExact(keepSkim).resolve(keepSkim, Component.noop);
    assert.deepEqual(story.model.openGaps, []);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial's sheets follow the depth pointed at, and the press that chooses one", () =>
  Effect.gen(function* () {
    // A kept word that is none of the dial's depths leaves it at Read, its default.
    const story = yield* Story.make(Dial, { kept: { depth: "everything" } });
    assert.equal(story.model.depth, "read");
    finishMeasurement(story);
    const hung = (depth) => ({ _tag: "Hung", preview: { depth, columns: [] } });
    const hang = () => story.pending.at(-1).command;
    story.send({ _tag: "Pointed", depth: "read" });
    assert.ok(hang().args.wait > 0, "the first sheets wait for the pointer to rest");
    story.resolve(hang(), hung("read"));
    assert.equal(story.model.preview.depth, "read");
    // Once they hang, the next depth's hang at once, and a move on the same one nothing.
    story.send({ _tag: "Pointed", depth: "read" });
    story.expectNone();
    story.send({ _tag: "Pointed", depth: "skim" });
    assert.deepEqual(hang().args, { depth: "skim", wait: 0 });
    story.resolve(hang(), hung("skim"));
    story.send({ _tag: "PointedAway" });
    assert.equal(story.model.preview, null);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("Skim keeps open awaiting widgets and their enclosing groups without .gist, and folds them once answered", () => {
  document.body.innerHTML = `<main id="doc">
    <lf-dial id="dial">
      <section id="open-section">
        <h2>Decision</h2>
        <p id="bg">Background prose.</p>
        <lf-group id="q-open" data-lf-reading-role="group">
          <p>Pick a rollout plan.</p>
          <lf-options id="pick-open"></lf-options>
        </lf-group>
      </section>
      <section id="custom-section">
        <h2>Custom widget</h2>
        <p id="custom-bg">More background.</p>
        <lf-custom-ask id="pick-custom"></lf-custom-ask>
      </section>
      <section id="closed-section">
        <h2>Hidden question</h2>
        <details id="closed-detail">
          <summary>Optional</summary>
          <lf-options id="pick-hidden"></lf-options>
        </details>
      </section>
    </lf-dial>
  </main>`;
  const dial = document.getElementById("dial");
  const obligation = (id, state, tag = "lf-options") => ({
    id: `widget:${id}`,
    source: { kind: "widget", id, tag },
    thread: null,
    message: null,
    prompt: { text: `Choose ${id}`, target: id },
    answer: state === "done" ? "A" : null,
    end: null,
    next_actor: state === "done" ? null : "user",
    state,
    reason: null,
    outcome: state === "done" ? "done" : null,
  });
  const publish = (obligations) => {
    const rows = obligations
      .filter((item) => item.next_actor === "user" && item.state !== "done")
      .map((item) =>
        servedObligationRow({
          id: item.id,
          kind: "widget",
          subject: { kind: "widget", id: item.source.id },
        }),
      );
    applicationState.identify(1);
    assert.ok(
      applicationState.adopt(
        servedState({
          browser: { views: { 1: { obligations, queues: { on_user: rows } } } },
        }),
        {
          ...applicationState.peek().document,
          registry: { $states: {} },
          authored: new Map(),
          descriptors: new Map(),
        },
      ),
    );
  };
  const foldedIds = () => {
    const reading = new Reading(dial);
    const blocks = [...reading.blocks(dial)];
    return reading
      .runs(blocks)
      .flatMap((run) => run.blocks.map((el) => el.id || el.localName));
  };
  try {
    // Open obligations (both grouped lf-options and an arbitrary custom awaiting tag):
    // Skim keeps each heading and open question/group without .gist, folds background
    // prose, and leaves a question inside a closed <details> folded.
    publish([
      obligation("pick-open", "waiting"),
      obligation("pick-custom", "waiting", "lf-custom-ask"),
      obligation("pick-hidden", "waiting"),
    ]);
    assert.deepEqual(foldedIds(), ["bg", "custom-bg", "closed-section"]);

    // Once answered (settled), Skim folds the non-.gist question sections too.
    publish([
      obligation("pick-open", "done"),
      obligation("pick-custom", "done", "lf-custom-ask"),
      obligation("pick-hidden", "waiting"),
    ]);
    assert.deepEqual(foldedIds(), ["open-section", "custom-section", "closed-section"]);
  } finally {
    document.body.replaceChildren();
  }
});

test("a dial restored at Skim keeps asking questions while waiting, refolds answered ones on ready, and holds later answers in view", async () => {
  const flush = async () => {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
    await afterDraw(() => {});
  };
  const obligation = (id, state) => ({
    id: `widget:${id}`,
    source: { kind: "widget", id, tag: "lf-options" },
    thread: null,
    message: null,
    prompt: { text: `Choose ${id}`, target: id },
    answer: state === "done" ? "A" : null,
    end: null,
    next_actor: state === "done" ? null : "user",
    state,
    reason: null,
    outcome: state === "done" ? "done" : null,
  });
  const descriptors = new Map([
    [
      "pick-answered",
      {
        id: "pick-answered",
        tag: "lf-options",
        document: { kind: "page", revision: 1 },
        declaration: { awaits: { value: "choose" } },
      },
    ],
    [
      "pick-open",
      {
        id: "pick-open",
        tag: "lf-options",
        document: { kind: "page", revision: 1 },
        declaration: { awaits: { value: "choose" } },
      },
    ],
  ]);
  const doc = () => ({
    ...applicationState.peek().document,
    registry: { $states: {} },
    authored: new Map(),
    descriptors,
  });
  const publishReady = (obligations) => {
    const rows = obligations
      .filter((item) => item.next_actor === "user" && item.state !== "done")
      .map((item) =>
        servedObligationRow({
          id: item.id,
          kind: "widget",
          subject: { kind: "widget", id: item.source.id },
        }),
      );
    applicationState.identify(1);
    assert.ok(
      applicationState.adopt(
        servedState({
          browser: { views: { 1: { obligations, queues: { on_user: rows } } } },
        }),
        doc(),
      ),
    );
  };

  adoptRegistry({
    "lf-dial": {},
    "lf-group": { reading_role: "group" },
    "lf-options": { awaits: { value: "choose" } },
    $modules: { "lf-dial": true },
  });
  documentRuntime.registry.set(
    Kept.family({ tag: "lf-dial", id: "restored-dial", name: "depth" }),
    "skim",
  );

  publishReady([]);
  applicationState.setPhase("waiting");

  const tpl = document.createElement("template");
  tpl.innerHTML = `<main id="restored-doc">
    <p class="lf-lede">Summary.</p>
    <lf-dial id="restored-dial">
      <section id="answered-section">
        <h2>Already decided</h2>
        <lf-group id="g-answered" data-lf-reading-role="group">
          <lf-options id="pick-answered"></lf-options>
        </lf-group>
      </section>
      <section id="still-open-section">
        <h2>Still open</h2>
        <lf-group id="g-open" data-lf-reading-role="group">
          <lf-options id="pick-open"></lf-options>
        </lf-group>
      </section>
    </lf-dial>
  </main>`;
  const nodes = walkSource(tpl.content);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, nodes);
  const answeredSection = () => container.querySelector("#answered-section");
  const openSection = () => container.querySelector("#still-open-section");

  try {
    await flush();
    // While waiting for the first reading, both asking sections stay visible at Skim.
    assert.equal(answeredSection()?.hasAttribute("hidden"), false);
    assert.equal(openSection()?.hasAttribute("hidden"), false);

    // First server reading arrives ("waiting" -> "ready"): the already-answered section
    // folds at Skim, while the still-open question stays visible.
    publishReady([
      obligation("pick-answered", "done"),
      obligation("pick-open", "waiting"),
    ]);
    await flush();
    assert.equal(answeredSection()?.getAttribute("hidden"), "until-found");
    assert.equal(openSection()?.hasAttribute("hidden"), false);

    // Answering the remaining question while already at Skim keeps it in view instead
    // of folding it out from under the reader's hand.
    publishReady([
      obligation("pick-answered", "done"),
      obligation("pick-open", "done"),
    ]);
    await flush();
    assert.equal(openSection()?.hasAttribute("hidden"), false);
  } finally {
    tree.close();
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
    container.remove();
    document.body.replaceChildren();
    applicationState.setPhase("ready");
  }
});
