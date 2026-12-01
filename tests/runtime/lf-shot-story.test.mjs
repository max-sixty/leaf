import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { AsyncResult, Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  evidenceOf,
  savedInspection,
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
const captureOf = ({ sources, metadata }) => ({
  sources,
  metadata,
  urls: sources,
  width: 600,
  height: 300,
});
const reading = {
  width: 600,
  height: 300,
  regions: [{ x: 10, y: 10, width: 20, height: 20, side: "after", kind: "changed" }],
  description: "1 changed area",
};

test("a replaced pair loads as the first does, its outlines and mask show only once read for its frames, and a refused pair draws none", () => {
  const first = captureOf(attrs());
  const revised = captureOf(attrs("/revised.png"));
  const mask = { url: "data:image/png;base64,bmV3", paper: null };
  const loaded = (value) => AsyncResult.success(value);
  const loading = (value) => AsyncResult.success(value, { waiting: true });
  const none = AsyncResult.initial();
  // The first pair's frames, reading and mask.
  assert.deepEqual(
    evidenceOf({
      capture: loaded(first),
      reading: loaded(reading),
      mask: loaded(mask),
    }),
    { capture: first, reading, mask, outlinable: true, error: null },
  );
  // While the replacement's frames load, the first pair's frames, reading and mask
  // stand, since the reading and the mask still read the frames drawn.
  assert.deepEqual(
    evidenceOf({
      capture: loading(first),
      reading: loaded(reading),
      mask: loaded(mask),
    }),
    { capture: first, reading, mask, outlinable: true, error: null },
  );
  // Once they load, its reading and mask wait for their own, and Outline changes stays
  // as the last reading left it, so it keeps focus.
  assert.deepEqual(
    evidenceOf({
      capture: loaded(revised),
      reading: loading(reading),
      mask: loading(mask),
    }),
    { capture: revised, reading: null, mask: null, outlinable: true, error: null },
  );
  // A refused pair draws no frames beside its refusal.
  assert.deepEqual(
    evidenceOf({
      capture: AsyncResult.fail("before is 600px wide and after is 1200px"),
      reading: none,
      mask: none,
    }),
    {
      capture: null,
      reading: null,
      mask: null,
      outlinable: false,
      error: "before is 600px wide and after is 1200px",
    },
  );
});

test("a pair's reading and mask read the frames its capture query holds, and a refused pair is reported", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    // The sources each query reads, or none where it is off.
    const reads = (name) =>
      story.queryInfo.find((query) => query.name === name)?.args?.sources?.after ??
      null;
    story.loaded("capture", captureOf(attrs()));
    assert.deepEqual(story.subscriptions, []);
    assert.equal(reads("reading"), "/after.png");
    assert.equal(reads("mask"), null);
    story.loaded("reading", reading);
    story.send({ _tag: "ViewChosen", view: "pixels" });
    story.resolve(KeepInTab, Component.noop);
    assert.deepEqual(story.subscriptions, ["HoldPresentation"]);
    assert.equal(reads("mask"), "/after.png");
    const mask = { url: "data:image/png;base64,bmV3", paper: null };
    story.loaded("mask", mask);
    assert.deepEqual(story.subscriptions, []);

    // While a replacement's frames load, the reading and the mask still read the frames
    // drawn, and once they load, the replacement's.
    const revised = attrs("/revised.png");
    story.props(props(null, "slider", revised));
    assert.deepEqual(story.subscriptions, ["HoldPresentation"]);
    assert.equal(reads("capture"), "/revised.png");
    assert.equal(reads("reading"), "/after.png");
    assert.equal(reads("mask"), "/after.png");
    story.loaded("capture", captureOf(revised));
    assert.deepEqual(story.subscriptions, ["HoldPresentation"]);
    assert.equal(reads("reading"), "/revised.png");
    assert.equal(reads("mask"), "/revised.png");
    story.loaded("reading", reading).loaded("mask", mask);
    assert.deepEqual(story.subscriptions, []);

    // A refused pair is reported as the widget's failure, and nothing reads it.
    story.props(props(null, "slider", attrs("/wide.png")));
    story.loadFailed("capture", "before is 600px wide and after is 1200px");
    const report = story.pending.find(
      ({ command }) => command.name === "ReportShotRefusal",
    );
    assert.equal(
      report?.command.args.reason,
      "before is 600px wide and after is 1200px",
    );
    story.resolve(report.command, Component.noop);
    assert.equal(reads("reading"), null);
    story
      .send({ _tag: "ViewChosen", view: "slider" })
      .resolve(KeepInTab, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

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
      assert.equal(keep.args.name, "inspection");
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
