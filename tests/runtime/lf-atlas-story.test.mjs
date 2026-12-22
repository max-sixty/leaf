import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import AtlasPlanWidget, {
  AtlasPlan,
  ShowAtlasChildren,
} from "../fixtures/pages/command-hub.page/widgets/lf-atlas-plan.js";
import { AtlasWorker } from "../fixtures/pages/command-hub.page/widgets/lf-atlas-worker.js";
import { AtlasTree } from "../fixtures/pages/command-hub.page/widgets/lf-atlas-tree.js";
import { registerTestWidget } from "./test-widgets.mjs";

registerTestWidget("lf-atlas-plan", AtlasPlanWidget);

test("the worktree keeps the snapshot it can show while new evidence is held", () =>
  Effect.gen(function* () {
    const id = "proof";
    const value = {
      [id]: {
        branch: "atlas/parser",
        base: "1a",
        head: "2b",
        ahead: 1,
        behind: 0,
        additions: 10,
        deletions: 3,
        commits: 1,
        tests: "running",
        observedAt: "2026-11-29T10:00:00Z",
      },
    };
    const latest = { [id]: { ...value[id], head: "3c", tests: "passing" } };
    // Each snapshot as the reading Leaf hands the tree, which it compares as itself.
    const reading = { value, origin: null };
    const later = { value: latest, origin: null };
    const s = yield* Story.make(AtlasTree, { id, value: reading });

    s.send({ _tag: "SnapshotRead", value: later, pending: true });
    assert.equal(s.model.value, reading);
    assert.equal(s.model.pending, true);

    s.send({ _tag: "ShowLatest" }).expectNone();
    assert.equal(s.model.release, 1);
    s.send({ _tag: "SnapshotRead", value: later, pending: false });
    assert.equal(s.model.value, later);
    assert.equal(s.model.pending, false);
  }).pipe(Effect.scoped, Effect.runSync));

test("Show latest requests the latest from the plan's children", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(AtlasPlan, {
      label: "Importer plan",
      overview: "overview",
    });
    s.send({ _tag: "PressedLatest" })
      .expectExact(ShowAtlasChildren.make({}))
      .resolve(ShowAtlasChildren, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("a revision that replaces the overview at the same address leaves Show latest enabled", async () => {
  adoptRegistry({
    "lf-atlas-plan": {},
    $modules: { "lf-atlas-plan": true },
  });
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<section id="overview"><button class="atlas-refresh" disabled>Show latest</button></section>' +
    '<lf-atlas-plan id="plan" overview="overview" label="Plan"><div data-atlas-pending></div></lf-atlas-plan>';
  const main = document.createElement("main");
  document.body.append(main);
  const tree = mountTree(main, walkSource(tpl.content));
  const flush = async () => {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
  };
  const button = () => main.querySelector(".atlas-refresh");
  try {
    await flush();
    assert.equal(button()?.hasAttribute("disabled"), false);
    const authored = document.createElement("section");
    authored.id = "overview";
    authored.innerHTML = '<button class="atlas-refresh" disabled>Show latest</button>';
    main.querySelector("#overview")?.replaceWith(authored);
    document.dispatchEvent(new CustomEvent("lf-page-interface"));
    await flush();
    assert.equal(button()?.hasAttribute("disabled"), false);
  } finally {
    tree.close();
    main.remove();
  }
});

test("a worker shows its report's note from its state, and releases a held one when asked", () =>
  Effect.gen(function* () {
    const note = "Checking declarations.";
    const verb = {
      action: "state",
      value: "working",
      detail: { value: "working", text: note },
    };
    const s = yield* Story.make(AtlasWorker, { id: "parser", state: { state: verb } });
    assert.equal(s.model.note, note);

    // A newer note held back while it is read leaves the one drawn.
    s.send({ _tag: "NoteRead", note, pending: true });
    assert.equal(s.model.note, note);
    assert.equal(s.model.pending, true);
    s.send({ _tag: "ShowLatest" }).expectNone();
    assert.equal(s.model.release, 1);
  }).pipe(Effect.scoped, Effect.runSync));
