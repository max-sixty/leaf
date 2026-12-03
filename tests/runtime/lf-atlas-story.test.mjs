import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { ShowHeld } from "/runtime/effect-widget.js";
import {
  AtlasPlan,
  ShowAtlasChildren,
} from "../../examples/command-hub.page/widgets/lf-atlas-plan.js";
import { AtlasWorker } from "../../examples/command-hub.page/widgets/lf-atlas-worker.js";
import { AtlasTree } from "../../examples/command-hub.page/widgets/lf-atlas-tree.js";

test("the worktree keeps the snapshot it can show while new evidence is held", () =>
  Effect.gen(function* () {
    const id = "proof";
    const host = Equal.byReferenceUnsafe(document.createElement("lf-atlas-tree"));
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
    const s = yield* Story.make(AtlasTree, { host, id, value });

    s.send({ _tag: "SnapshotRead", value: latest, pending: true });
    assert.equal(s.model.value, value);
    assert.equal(s.model.pending, true);

    s.send({ _tag: "ShowLatest" })
      .expectExact(ShowHeld.make())
      .resolve(ShowHeld, Component.noop);
    s.send({ _tag: "SnapshotRead", value: latest, pending: false });
    assert.equal(s.model.value, latest);
    assert.equal(s.model.pending, false);
  }).pipe(Effect.scoped, Effect.runSync));

test("Show latest requests the latest from the plan's children", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-atlas-plan"));
    const s = yield* Story.make(AtlasPlan, {
      host,
      label: "Importer plan",
      button: Equal.byReferenceUnsafe(document.createElement("button")),
    });
    s.send({ _tag: "PressedLatest" }).expectExact(ShowAtlasChildren);
    assert.equal(s.pending[0].command.args.host, host);
    s.resolve(ShowAtlasChildren, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("a worker shows its report's note from its state, and releases a held one when asked", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-atlas-worker"));
    const note = "Checking declarations.";
    const verb = {
      action: "state",
      value: "working",
      detail: { value: "working", text: note },
    };
    const s = yield* Story.make(AtlasWorker, { host, state: { state: verb } });
    assert.equal(s.model.note, note);

    // A newer note held back while it is read leaves the one drawn.
    s.send({ _tag: "NoteRead", note, pending: true });
    assert.equal(s.model.note, note);
    assert.equal(s.model.pending, true);
    s.send({ _tag: "ShowLatest" })
      .expectExact(ShowHeld)
      .resolve(ShowHeld, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
