import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept } from "/runtime/effect-widget.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { EMPTY_SOURCE, pageSourceAtom } from "/runtime/state/page-source.js";
import { servedOnListRow, servedState } from "../served.mjs";
import { Dial, DialReading, planSkim } from "../../packages/detail/widgets/dial.js";
import "../../packages/detail/widgets/lf-dial.js";

const ready = (story) =>
  story.shared(DialReading, {
    phase: "ready",
    awaiting: [],
    plan: planSkim([], new Set(), "", readAtom),
    sizes: { skim: 0, read: 0, all: 0, bars: { skim: [], read: [], all: [] } },
  });

const keeps = (story, kept) => {
  const sets = Object.entries(kept).map(([name, value]) =>
    Kept.set({ id: "dial", name, scope: undefined }, value),
  );
  story.expectExact(...sets);
  for (const set of sets) story.resolve(set, Component.noop);
};

test("the tab keeps the depth and the gaps opened at Skim, until a turn folds them", () =>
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
      keeps(story, { depth, openGaps: [] });
      story.expectNone();
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    assert.deepEqual(story.model.openGaps, []);
    assert.equal(story.model.turn._tag, "Gap");
    story.send({ _tag: "GapOpened", seq: story.model.turn.seq, gap: "report:0" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    assert.equal(story.model.turned, story.model.turn.seq);
    keeps(story, { openGaps: ["report:0"] });
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.deepEqual(story.model.openGaps, ["report:0"]);
    assert.equal(story.model.turn.depth, "skim");
    story.send({ _tag: "Turned", seq: story.model.turn.seq, depth: "skim" });
    keeps(story, { depth: "skim", openGaps: [] });
    assert.deepEqual(story.model.openGaps, []);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial's sheets follow the depth pointed at, and the press that chooses one", () =>
  Effect.gen(function* () {
    // A kept word that is none of the dial's depths leaves it at Read, its default.
    const story = yield* Story.make(Dial, { kept: { depth: "everything" } });
    assert.equal(story.model.depth, "read");
    ready(story);
    const hung = (depth) => ({ _tag: "Hung", depth });
    const hang = () => story.pending.at(-1).command;
    story.send({ _tag: "Pointed", depth: "read" });
    assert.deepEqual(hang().args, { depth: "read" });
    story.resolve(hang(), hung("read"));
    assert.equal(story.model.preview, "read");
    // Once they hang, the next depth hangs at once, and a move on the same one nothing.
    story.send({ _tag: "Pointed", depth: "read" });
    story.expectNone();
    story.send({ _tag: "Pointed", depth: "skim" });
    assert.equal(story.model.preview, "skim");
    story.expectNone();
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
    planSkim(children, new Set(awaiting), "dial", readAtom).runs.flatMap((run) =>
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

test("Skim folds an entry whole before a gist that opens with a heading of its rank", () => {
  const tpl = document.createElement("template");
  tpl.innerHTML = `
    <h2 id="group">Records</h2>
    <section id="source"><h3>data-source</h3><p>Its fields.</p></section>
    <section id="delivery" class="gist"><h3>delivery</h3><p>Its fields.</p></section>`;
  const { blocks, kept } = planSkim(
    walkSource(tpl.content),
    new Set(),
    "dial",
    readAtom,
  );
  assert.deepEqual(
    blocks.map((block) => [block.attrs.id, kept.has(block)]),
    [
      ["group", true],
      ["source", false],
      ["delivery", true],
    ],
  );
});

test("a dial restored at Skim keeps asking questions while waiting, refolds answered ones on ready, and holds later answers in view", async () => {
  const question = (id, state) => ({
    id: `widget:${id}`,
    source: { kind: "widget", id, tag: "lf-options" },
    thread: null,
    message: null,
    prompt: { text: `Choose ${id}`, target: id },
    answer: state === "ended" ? "A" : null,
    end: null,
    next_actor: state === "ended" ? null : "user",
    state,
    reason: null,
    outcome: state === "ended" ? "done" : null,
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
  const publishReady = (questions) => {
    const rows = questions
      .filter((item) => item.next_actor === "user" && item.state !== "ended")
      .map((item) =>
        servedOnListRow(item, { subject: { kind: "widget", id: item.source.id } }),
      );
    applicationState.identify(1);
    assert.ok(
      applicationState.adopt(
        servedState({
          browser: { views: { 1: { questions, on_lists: { on_user: rows } } } },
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
    await drawSettled();
    // While waiting for the first reading, both asking sections stay visible at Skim.
    assert.equal(answeredSection()?.hasAttribute("hidden"), false);
    assert.equal(openSection()?.hasAttribute("hidden"), false);

    // First server reading arrives ("waiting" -> "ready"): the already-answered section
    // folds at Skim, while the still-open question stays visible.
    publishReady([
      question("pick-answered", "ended"),
      question("pick-open", "waiting"),
    ]);
    await drawSettled();
    assert.equal(answeredSection()?.getAttribute("hidden"), "until-found");
    assert.equal(openSection()?.hasAttribute("hidden"), false);

    // Answering the remaining question while already at Skim keeps it in view instead
    // of folding it out from under the reader's hand.
    publishReady([question("pick-answered", "ended"), question("pick-open", "ended")]);
    await drawSettled();
    assert.equal(openSection()?.hasAttribute("hidden"), false);
  } finally {
    tree.close();
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
    container.remove();
    document.body.replaceChildren();
    applicationState.setPhase("ready");
  }
});
