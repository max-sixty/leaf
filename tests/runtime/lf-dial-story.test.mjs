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
import {
  Dial,
  DialObligations,
  DialReading,
  planSkim,
} from "../../packages/detail/widgets/dial.js";
import "../../packages/detail/widgets/lf-dial.js";

const readyObligations = {
  phase: "ready",
  signature: "",
  openAwaitingIds: [],
  openAwaitingKeys: [],
};

const ready = (story) => {
  story.shared(DialObligations, readyObligations);
  const sizes = { skim: 0, read: 0, all: 0, bars: { skim: [], read: [], all: [] } };
  story.shared(DialReading, { plan: planSkim([], new Set(), ""), sizes });
};

// The tab keeps `depth` via `Kept.set`.
test("a new depth turns the page and is kept in the tab, while refolding only turns", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Dial, { id: "dial", kept: { depth: "skim" } });
    assert.equal(story.model.depth, "skim");
    ready(story);

    for (const depth of ["read", "skim"]) {
      const previous = story.model.depth;
      const seq = story.model.turn.seq;
      // The choice is a turn the page's Mount makes once it has read the page.
      story.send({ _tag: "Chosen", depth });
      assert.equal(story.model.depth, previous);
      assert.deepEqual(story.model.turn, { _tag: "Depth", seq: seq + 1, depth });
      story.expectNone();
      story.send({ _tag: "Turned", seq: seq + 1, depth });
      assert.equal(story.model.depth, depth);
      // The Mount's args now show the turn made, which tells it to put the page back.
      assert.equal(story.model.turned, seq + 1);
      const keepDepth = Kept.set(
        { id: "dial", name: "depth", scope: undefined },
        depth,
      );
      story.expectExact(keepDepth).resolve(keepDepth, Component.noop);
      story.expectNone();
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    assert.deepEqual(story.model.openGaps, []);
    assert.equal(story.model.turn._tag, "Gap");
    story.send({ _tag: "GapOpened", seq: story.model.turn.seq, gap: "report:0" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    assert.equal(story.model.turned, story.model.turn.seq);
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    assert.equal(story.model.turn.depth, "skim");
    story.send({ _tag: "Turned", seq: story.model.turn.seq, depth: "skim" });
    const keepSkim = Kept.set({ id: "dial", name: "depth", scope: undefined }, "skim");
    story.expectExact(keepSkim).resolve(keepSkim, Component.noop);
    assert.deepEqual(story.model.openGaps, []);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial's sheets follow the depth pointed at, and the press that chooses one", () =>
  Effect.gen(function* () {
    // A kept word that is none of the dial's depths leaves it at Read, its default.
    const story = yield* Story.make(Dial, { kept: { depth: "everything" } });
    assert.equal(story.model.depth, "read");
    ready(story);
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
  adoptRegistry({
    "lf-group": { reading_role: "group" },
    "lf-options": { awaits: { value: "choose" } },
  });
  const tpl = document.createElement("template");
  tpl.innerHTML = `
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
    </section>`;
  const children = walkSource(tpl.content);
  const foldedIds = (awaiting) =>
    planSkim(children, new Set(awaiting), "dial").runs.flatMap((run) =>
      run.blocks.map((block) => block.attrs.id || block.tag),
    );
  // Open questions, a grouped lf-options and an arbitrary custom awaiting tag alike:
  // Skim keeps each heading and open question or group without .gist, folds the
  // background prose, and leaves a question inside a closed <details> folded.
  assert.deepEqual(foldedIds(["pick-open", "pick-custom", "pick-hidden"]), [
    "bg",
    "custom-bg",
    "closed-section",
  ]);
  // Once they are answered, Skim folds the question sections too.
  assert.deepEqual(foldedIds(["pick-hidden"]), [
    "open-section",
    "custom-section",
    "closed-section",
  ]);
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
    Kept.family({ id: "restored-dial", name: "depth" }),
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
