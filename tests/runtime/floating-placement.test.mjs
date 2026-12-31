/* A floating box's placement: one a later placement replaced writes nothing, so the later
   placement's plane, spot and size hold; and each
   scroll around the element it is watched against, and then around the words it stands
   beside, solves it again, once. */

import assert from "node:assert/strict";
import test from "node:test";
import { AtomRegistry, Effect, Fiber, Scope } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";

const { floatingPlacement } =
  await import("/runtime/annotations/annotation-overlay/floating.js");

const placementOf = (floating, update = () => {}) =>
  Effect.runSync(
    floatingPlacement({ floating, update }).pipe(
      Scope.provide(Scope.makeUnsafe()),
      Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
    ),
  );

test("a replaced placement neither moves nor resizes the box, however late its answer", async () => {
  const floating = document.createElement("div");
  const placement = placementOf(floating);
  const held = {
    edges: { x: "left", y: "top" },
    width: 50,
    height: 30,
    block: { width: 400, height: 300 },
  };
  // Asks for a placement at `x` in `plane`, whose solver sizes the box as it answers.
  const ask = (x, plane, offset) => {
    const solver = Promise.withResolvers();
    const fiber = placement.place(
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const answer = yield* placement.position(
          async () => {
            await solver.promise;
            if (!signal.aborted) floating.style.width = `${x}px`;
            return {
              x,
              y: 20,
              middlewareData: { held, anchorAt: { offset, toWindow: { x: 0, y: 0 } } },
            };
          },
          { getBoundingClientRect: () => new DOMRect(10, 20, 50, 30) },
          { middleware: [] },
          () => plane,
          null,
        );
        placement.stand(answer);
      }).pipe(Effect.scoped),
    );
    return { answer: solver.resolve, ended: Effect.runPromise(Fiber.await(fiber)) };
  };
  const stands = () => [
    floating.dataset.lfPlane,
    floating.style.left,
    floating.style.width,
  ];

  const older = ask(0, "page", { x: 0, y: 0 });
  const newer = ask(10, "window", null);
  newer.answer();
  await newer.ended;
  assert.deepEqual(stands(), ["window", "10px", "10px"]);
  older.answer();
  await older.ended;
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(stands(), ["window", "10px", "10px"]);

  const last = ask(30, "window", null);
  placement.stop();
  last.answer();
  await last.ended;
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(stands(), [undefined, "", "10px"], "a stopped box stands nowhere");
});

test("each scroll around what a box is watched against or stood beside solves it again, once", async () => {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  const row = document.createElement("p");
  scroller.append(row);
  const floating = document.createElement("div");
  document.body.append(scroller, floating);
  let updates = 0;
  const placement = placementOf(floating, () => updates++);
  /** @type {unknown} */
  let asked = null;
  placement.watch(row, { contextElement: row }, (reference, box, update, options) => {
    asked = options;
    return () => {};
  });
  assert.deepEqual(asked, { ancestorScroll: false });
  const answer = {
    x: 0,
    y: 0,
    middlewareData: {
      held: {
        edges: { x: "left", y: "top" },
        width: 50,
        height: 30,
        block: { width: 400, height: 300 },
      },
      anchorAt: { offset: null },
    },
  };
  const position = (contextNode) =>
    Effect.runPromise(
      placement.position(
        async () => answer,
        { contextNode, getBoundingClientRect: () => new DOMRect(10, 20, 50, 30) },
        { middleware: [] },
        () => "window",
        contextNode,
      ),
    );
  const scrolled = () => {
    updates = 0;
    scroller.dispatchEvent(new Event("scroll"));
    return updates;
  };
  assert.equal(
    scrolled(),
    1,
    "watched before any placement stands it, the box hears the row's scroller",
  );
  await position(row);
  await position(row);
  assert.equal(scrolled(), 1, "the row's scroller solves the box once per scroll");
  await position(null);
  assert.equal(
    scrolled(),
    0,
    "placed against nothing it holds, the scroller is let go",
  );
  await position(row);
  placement.stop();
  assert.equal(scrolled(), 0, "a stopped placement hears no scroll");
  scroller.remove();
  floating.remove();
});
