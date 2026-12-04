import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { keepMember } from "/runtime/state/tab-store.js";
import { servedObligationRow, servedState } from "../served.mjs";
import { Dial, Reading } from "../../packages/detail/widgets/dial.js";
import "../../packages/detail/widgets/lf-dial.js";

const finishMeasurement = (story) => {
  const [{ command }] = story.pending;
  assert.equal(command.name, "MeasureDialPage");
  const sizes = { skim: 0, read: 0, all: 0, bars: { skim: [], read: [], all: [] } };
  story.resolve(command, { _tag: "Measured", sizes });
  assert.deepEqual(story.model.sizes, sizes);
};

// The tab keeps `depth` as the Model holds it (lf-dial.ts, `members`).
test("a new depth turns the page and is kept in the tab, while refolding only turns", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Dial, { kept: { depth: "skim" } });
    assert.equal(story.model.depth, "skim");
    finishMeasurement(story);

    for (const depth of ["read", "skim"]) {
      const previous = story.model.depth;
      story.send({ _tag: "Chosen", depth });
      const [turn] = story.pending.map(({ command }) => command);
      assert.equal(story.model.depth, previous);
      assert.equal(turn.name, "TurnDialPage");
      assert.deepEqual(turn.args, { depth });
      story.resolve(turn, { _tag: "Turned", depth });
      assert.equal(story.model.depth, depth);
      story.expectNone();
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    assert.equal(story.model.lastGap, null);
    story.resolve(story.pending[0].command, { _tag: "GapOpened", gap: "report:0" });
    assert.equal(story.model.lastGap, "report:0");
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.equal(story.model.lastGap, "report:0");
    const [refold] = story.pending;
    assert.equal(refold.command.name, "TurnDialPage");
    assert.equal(refold.command.args.depth, "skim");
    story.resolve(refold.command, { _tag: "Turned", depth: "skim" });
    assert.equal(story.model.lastGap, null);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial holds its preview through the press that aims at a new depth", () =>
  Effect.gen(function* () {
    // A kept word that is none of the dial's depths leaves it at Read, its default.
    const story = yield* Story.make(Dial, { kept: { depth: "everything" } });
    assert.equal(story.model.depth, "read");
    finishMeasurement(story);
    const first = { serial: 1, depth: "read", columns: [] };
    const second = { serial: 2, depth: "skim", columns: [] };
    story.send({ _tag: "PreviewRead", preview: first });
    story.send({ _tag: "Pressed" });
    story.send({ _tag: "PreviewEnded", serial: first.serial });
    assert.equal(story.model.preview.depth, "read");
    story.expectNone();

    story.send({ _tag: "PreviewRead", preview: second });
    story.send({ _tag: "Released" });
    assert.equal(story.model.preview.depth, "skim");
    story.expectNone();

    story.send({ _tag: "PreviewEnded", serial: second.serial });
    assert.equal(story.model.preview, null);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("Skim keeps open awaiting widgets and their enclosing groups without .gist, and folds them once answered", () => {
  document.body.innerHTML = `<main id="doc">
    <lf-dial id="dial"></lf-dial>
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
  </main>`;
  const main = document.getElementById("doc");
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
          ...applicationState.read().document,
          registry: { $states: {} },
          authored: new Map(),
          descriptors: new Map(),
        },
      ),
    );
  };
  const foldedIds = () => {
    const reading = new Reading(dial, main);
    const blocks = [...reading.blocks(main)];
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
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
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
    ...applicationState.read().document,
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

  // Place authored HTML in the document before capturing descriptors (as boot step 5 does).
  document.body.innerHTML = `<main id="restored-doc">
    <p class="lf-lede">Summary.</p>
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
  </main>`;
  publishReady([]);
  applicationState.setPhase("waiting");

  const dial = document.createElement("lf-dial");
  dial.id = "restored-dial";
  keepMember(dial, "depth", undefined, "skim");

  const main = document.getElementById("restored-doc");
  const answeredSection = document.getElementById("answered-section");
  const openSection = document.getElementById("still-open-section");
  main.insertBefore(dial, answeredSection);

  try {
    await flush();
    // While waiting for the first reading, both asking sections stay visible at Skim.
    assert.equal(answeredSection.hasAttribute("hidden"), false);
    assert.equal(openSection.hasAttribute("hidden"), false);

    // First server reading arrives ("waiting" -> "ready"): the already-answered section
    // folds at Skim, while the still-open question stays visible.
    publishReady([
      obligation("pick-answered", "done"),
      obligation("pick-open", "waiting"),
    ]);
    await flush();
    assert.equal(answeredSection.getAttribute("hidden"), "until-found");
    assert.equal(openSection.hasAttribute("hidden"), false);

    // Answering the remaining question while already at Skim keeps it in view instead
    // of folding it out from under the reader's hand.
    publishReady([
      obligation("pick-answered", "done"),
      obligation("pick-open", "done"),
    ]);
    await flush();
    assert.equal(openSection.hasAttribute("hidden"), false);
  } finally {
    document.body.replaceChildren();
    applicationState.setPhase("ready");
  }
});
