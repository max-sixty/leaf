import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { AsyncResult, Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  inspectionKey,
  savedInspection,
  settled,
  Shot,
} from "../../packages/default/widgets/shot-component.js";

const metadata = { pixelRatio: 2, focus: undefined };
const attrs = (after = "/after.png", facts = metadata) => ({
  alt: "Changed controls",
  sources: { before: "/before.png", after },
  metadata: facts,
});
const host = Equal.byReferenceUnsafe(document.createElement("lf-shot"));
host.id = "pair";
const props = (saved = null, opening = "slider", attributes = attrs()) => ({
  host,
  attributes,
  opening,
  saved,
  optionsId: "shot-options",
  reservedWidth: 600,
  reservedHeight: 300,
});
const requestOf = ({ sources, metadata }) => ({ sources, metadata });
const captureOf = (attributes) => ({
  ...requestOf(attributes),
  urls: attributes.sources,
  width: 600,
  height: 300,
});
const reading = { width: 600, height: 300, regions: [], description: "Changed" };
const mask = { url: "data:image/png;base64,bmV3", paper: null };

test("a new pair shows once its reading, and in Pixels its mask, stands beside it, and a refused pair never shows", () => {
  const before = attrs();
  const after = attrs("/revised.png");
  const shown = requestOf(before);
  const model = { shown, view: "slider" };
  const none = AsyncResult.initial();
  const loading = AsyncResult.initial(true);
  const queries = {
    shownCapture: AsyncResult.success(captureOf(before)),
    shownReading: AsyncResult.success(reading),
    shownMask: none,
    capture: AsyncResult.success(captureOf(after)),
    reading: loading,
    mask: none,
  };
  const at = (model, attributes, queries) =>
    settled(model, props(null, "slider", attributes), queries);
  // Its frames alone leave the shown pair; its reading brings it on screen.
  assert.equal(at(model, after, queries), shown);
  const read = { ...queries, reading: AsyncResult.success(reading) };
  assert.deepEqual(at(model, after, read), requestOf(after));
  // In Pixels it waits for its mask too.
  const pixels = { ...model, view: "pixels" };
  assert.equal(at(pixels, after, { ...read, mask: loading }), shown);
  assert.deepEqual(
    at(pixels, after, { ...read, mask: AsyncResult.success(mask) }),
    requestOf(after),
  );
  // A pair whose frames are refused never shows.
  const refused = { ...queries, capture: AsyncResult.fail("before is 600px wide") };
  assert.equal(at(model, after, refused), shown);
  // Frames still loading, or loaded for an earlier pair, show nothing new.
  const stale = AsyncResult.success(captureOf(after), { waiting: true });
  assert.equal(at(model, after, { ...read, capture: stale }), shown);

  // The first pair, before its reading, gives way as soon as new frames load.
  const unread = { ...queries, shownReading: loading };
  assert.deepEqual(at(model, after, unread), requestOf(after));
  // So do new facts for the pair on screen, which keep its reading.
  const focused = attrs("/after.png", {
    pixelRatio: 2,
    focus: { x: 0, y: 0, width: 100, height: 50 },
  });
  assert.deepEqual(
    at(model, focused, {
      ...queries,
      capture: AsyncResult.success(captureOf(focused)),
    }),
    requestOf(focused),
  );
  // With the pair on screen the one the markup names, nothing moves.
  assert.equal(at(model, before, read), shown);

  // Before any pair has shown, the first frames to load for the pair the markup names
  // show, and none it has since replaced.
  const opening = { shown: null, view: "slider" };
  const first = { ...queries, capture: AsyncResult.success(captureOf(before)) };
  assert.deepEqual(at(opening, before, first), requestOf(before));
  assert.equal(at(opening, after, { ...queries, capture: stale }), null);
});

test("the slider toggles its endpoints without undoing a drag or forgetting its position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.keepPending("capture");
    // Each message that moves the divider or the view keeps the inspection for the tab.
    const send = (message) => story.send(message).resolve(KeepInTab, Component.noop);
    const press = () => story.send({ _tag: "DividerPressed", onHandle: false });
    const click = () => send({ _tag: "SliderClicked" });
    press();
    click();
    assert.equal(story.model.position, 100);
    press();
    click();
    assert.equal(story.model.position, 0);
    press();
    send({ _tag: "DividerRead", position: 23 });
    // A click that ends a drag moves nothing, so it keeps nothing.
    story.send({ _tag: "SliderClicked" });
    send({ _tag: "ViewChosen", view: "pair" });
    send({ _tag: "ViewChosen", view: "slider" });
    assert.equal(story.model.position, 23);
  }).pipe(Effect.scoped, Effect.runSync));

test("a shot keeps each choice that differs from where it opens, and opens in them again", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.keepPending("capture");
    /** @param {any} s @param {string} name */
    const pending = (s, name) => {
      const found = s.pending.find(({ command }) => command.name === name);
      assert.ok(found, `expected ${name}`);
      return found.command;
    };
    // What the latest choice kept for the tab, settled.
    const kept = () => {
      const keep = pending(story, "leaf/KeepInTab");
      assert.equal(keep.args.key, inspectionKey("pair"));
      story.resolve(keep, Component.noop);
      return keep.args.value;
    };
    // A scale chosen alone keeps the scale alone, so the pair still opens in the view
    // its author names.
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    assert.deepEqual(savedInspection(kept()), { scale: "actual" });
    story.send({ _tag: "ScaleChosen", scale: "fit" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    assert.equal(kept(), null);
    story.send({ _tag: "ViewChosen", view: "pair" });
    kept();
    story.send({ _tag: "OutlinesChanged", outlines: true });
    kept();
    story.send({ _tag: "FullFrameChanged", full: true });
    kept();
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    const saved = savedInspection(kept());
    assert.deepEqual(saved, {
      view: "pair",
      scale: "actual",
      full: true,
      outlines: true,
    });

    // The same shot mounted again, as a thread view that opens again mounts it, opens
    // in what the tab kept.
    const again = yield* Story.make(Shot, props(saved));
    again.keepPending("capture");
    assert.deepEqual(
      [again.model.view, again.model.scale, again.model.full, again.model.outlines],
      ["pair", "actual", true, true],
    );
    const authored = yield* Story.make(Shot, props({ scale: "actual" }, "pair"));
    authored.keepPending("capture");
    assert.deepEqual([authored.model.view, authored.model.scale], ["pair", "actual"]);
    assert.equal(savedInspection("not json"), null);
    assert.equal(savedInspection(null), null);
  }).pipe(Effect.scoped, Effect.runSync));
