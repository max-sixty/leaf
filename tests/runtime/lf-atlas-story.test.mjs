import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { ShowHeld } from "/runtime/widget-services.js";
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
    const s = yield* Story.make(AtlasTree, { host, id, ready: true, value });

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

test("Show latest releases the plan's stopped work and requests the latest from its children", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-atlas-plan"));
    const s = yield* Story.make(AtlasPlan, {
      host,
      label: "Importer plan",
      overview: {
        region: Equal.byReferenceUnsafe(document.createElement("section")),
        list: Equal.byReferenceUnsafe(document.createElement("ul")),
        button: Equal.byReferenceUnsafe(document.createElement("button")),
        counts: {
          progress: "0 / 1 complete",
          running: 0,
          workers: 0,
          quiet: 0,
          stopped: 1,
        },
        stopped: [["parse", "Parser review"]],
        pending: true,
      },
    });
    s.send({ _tag: "PressedLatest" }).expectExact(ShowHeld, ShowAtlasChildren);
    assert.equal(s.pending[1].command.args.host, host);
    s.resolve(ShowHeld, Component.noop).resolve(ShowAtlasChildren, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("a worker asked for the latest releases its own held report", () =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-atlas-worker"));
    const s = yield* Story.make(AtlasWorker, {
      host,
      stateWord: "working",
      pending: true,
      quiet: false,
      report: { text: "Checking declarations.", heard: null },
    });
    s.send({ _tag: "ShowLatest" })
      .expectExact(ShowHeld)
      .resolve(ShowHeld, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
