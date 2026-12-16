import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { AsyncResult, Component, Effect } from "/vendor/effect-ui.js";
import { Busy, Kept, ShowFailure } from "/runtime/effect-widget.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import { ComposeThread } from "/runtime/threads.js";
import { InKeyScope } from "/runtime/dom/keyboard/key-location.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Commentable } from "../../packages/default/widgets/comment-mark.js";
import {
  evidenceOf,
  inspectionOf,
  readAttributes,
  Shot,
} from "../../packages/default/widgets/shot-component.js";

const metadata = { pixelRatio: 2, focus: undefined };
const attrs = (after = "/after.png", facts = metadata) => ({
  alt: "Changed controls",
  sources: { before: "/before.png", after },
  metadata: facts,
});
/** @param {unknown} [inspection] What the tab kept of the reader's inspection. */
const props = (inspection, opening = "slider", attributes = attrs()) => ({
  id: "shot",
  attrs: {
    alt: attributes.alt,
    before: attributes.sources.before,
    after: attributes.sources.after,
    ...(attributes.metadata.pixelRatio !== undefined
      ? { density: String(attributes.metadata.pixelRatio) }
      : {}),
    view: opening,
  },
  kept: { inspection },
});
const keepInspection = (value) =>
  Kept.set({ id: "shot", name: "inspection", scope: undefined }, value);
const settleKept = (story, expected) => {
  const cmd = keepInspection(expected);
  story.expectHas(cmd).resolve(cmd, Component.noop);
};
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
    { capture: first, reading, mask, error: null },
  );
  // While the replacement's frames load, the first pair's frames, reading and mask
  // stand, since the reading and the mask still read the frames drawn.
  assert.deepEqual(
    evidenceOf({
      capture: loading(first),
      reading: loaded(reading),
      mask: loaded(mask),
    }),
    { capture: first, reading, mask, error: null },
  );
  // Once they load, its reading and mask wait for their own, so none stands over
  // another pair's frames.
  assert.deepEqual(
    evidenceOf({
      capture: loaded(revised),
      reading: loading(reading),
      mask: loading(mask),
    }),
    { capture: revised, reading: null, mask: null, error: null },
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
      error: "before is 600px wide and after is 1200px",
    },
  );
});

test("a pair's reading and mask run lazily on the frames its capture query holds, and a refused pair is reported", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    // The sources each query reads, or none where it is off.
    const reads = (name) =>
      story.queryInfo.find((query) => query.name === name)?.args?.sources?.after ??
      null;
    // Neither outlines nor the pixel mask run on initial load when off.
    story.loaded("capture", captureOf(attrs()));
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), null);

    // Switching to Pixels runs only the pixel mask, never outline analysis.
    story.send({ _tag: "ViewChosen", view: "pixels" });
    settleKept(story, { view: "pixels" });
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), "/after.png");
    const mask = { url: "data:image/png;base64,bmV3", paper: null };
    story.loaded("mask", mask);

    // Turning on outlines while in Slider starts reading; switching to Pixels pauses it
    // and runs the mask; returning to Pair resumes it on the drawn pair.
    story.send({ _tag: "ViewChosen", view: "slider" });
    settleKept(story, {});
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), null);
    story.send({ _tag: "OutlinesChanged", outlines: true });
    settleKept(story, { outlines: true });
    assert.equal(reads("reading"), "/after.png");
    assert.equal(reads("mask"), null);
    story.loaded("reading", reading);

    // While a replacement's frames load, an active reading still reads the frames
    // drawn, and once they load, the replacement's.
    const revised = attrs("/revised.png");
    story.props(props(undefined, "slider", revised));
    assert.equal(reads("capture"), "/revised.png");
    assert.equal(reads("reading"), "/after.png");
    story.loaded("capture", captureOf(revised));
    assert.equal(reads("reading"), "/revised.png");
    story.loaded("reading", reading);

    // Switching to Pixels suspends outline analysis even while outlines remain checked,
    // and replacing the pair in Pixels updates only the mask.
    story.send({ _tag: "ViewChosen", view: "pixels" });
    settleKept(story, { view: "pixels", outlines: true });
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), "/revised.png");
    story.loaded("mask", mask);
    const second = attrs("/second.png");
    story.props(props(undefined, "slider", second));
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), "/revised.png");
    story.loaded("capture", captureOf(second));
    assert.equal(reads("reading"), null);
    assert.equal(reads("mask"), "/second.png");
    story.loaded("mask", mask);

    // Returning to Slider runs reading for the replacement; turning outlines off stops it.
    story.send({ _tag: "ViewChosen", view: "slider" });
    settleKept(story, { outlines: true });
    assert.equal(reads("reading"), "/second.png");
    assert.equal(reads("mask"), null);
    story.loaded("reading", reading);
    story.send({ _tag: "OutlinesChanged", outlines: false });
    settleKept(story, {});
    assert.equal(reads("reading"), null);
    story.send({ _tag: "OutlinesChanged", outlines: true });
    settleKept(story, { outlines: true });
    assert.equal(reads("reading"), "/second.png");
    story.loaded("reading", reading);

    // A refused pair draws no frames and nothing reads it.
    story.props(props(undefined, "slider", attrs("/wide.png")));
    story.loadFailed("capture", "before is 600px wide and after is 1200px");
    assert.equal(reads("reading"), null);
    story.send({ _tag: "OutlinesChanged", outlines: false });
    settleKept(story, {});

    // In Scene, Busy stays in view while capture, active reading, or active mask is
    // waiting, and a refused pair reports through ShowFailure.
    const scene = Scene.start(Shot, props(undefined, "pixels"));
    scene.shared(Commentable, true);
    scene.shared(InKeyScope, false);
    scene.shared(ScopeBindings, {});
    scene.shared(AdvertisesKeys, true);
    assert.equal(Scene.children(scene.view, Busy).length, 1);
    scene.loaded("capture", captureOf(attrs()));
    assert.equal(Scene.children(scene.view, Busy).length, 1);
    scene.loaded("mask", mask);
    assert.deepEqual(Scene.children(scene.view, Busy), []);
    scene.props(props(undefined, "pixels", revised));
    assert.equal(Scene.children(scene.view, Busy).length, 1);
    scene.loaded("capture", captureOf(revised));
    assert.equal(Scene.children(scene.view, Busy).length, 1);
    scene.loaded("mask", mask);
    assert.deepEqual(Scene.children(scene.view, Busy), []);
    scene.expectMount(ReadingRegion({ name: "before" }));
    scene.expectMount(ReadingRegion({ name: "after" }));
    scene.props(props(undefined, "pixels", attrs("/wide.png")));
    scene.loadFailed("capture", "before is 600px wide and after is 1200px");
    assert.deepEqual(
      Scene.children(scene.view, ShowFailure).map(({ props }) => props),
      [{ reason: "before is 600px wide and after is 1200px" }],
    );

    const outlined = Scene.start(Shot, props({ outlines: true }));
    outlined.shared(Commentable, true);
    outlined.shared(InKeyScope, false);
    outlined.shared(ScopeBindings, {});
    outlined.shared(AdvertisesKeys, true);
    assert.equal(Scene.children(outlined.view, Busy).length, 1);
    outlined.loaded("capture", captureOf(attrs()));
    assert.equal(Scene.children(outlined.view, Busy).length, 1);
    outlined.loaded("reading", reading);
    assert.deepEqual(Scene.children(outlined.view, Busy), []);
  }).pipe(Effect.scoped, Effect.runSync));

test("the slider toggles its endpoints without undoing a drag or forgetting its position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.keepPending("capture");
    // What the tab keeps of the inspection, after each message that moves the divider
    // or the view.
    const kept = () => inspectionOf(story.model, props());
    const press = () => story.send({ _tag: "DividerPressed" });
    const click = () => story.send({ _tag: "SliderClicked" });
    press();
    click();
    assert.equal(story.model.position, 100);
    assert.deepEqual(kept(), { position: 100 });
    settleKept(story, { position: 100 });
    press();
    click();
    assert.equal(story.model.position, 0);
    assert.deepEqual(kept(), { position: 0 });
    settleKept(story, { position: 0 });
    press();
    story.send({ _tag: "DividerRead", position: 23 });
    assert.deepEqual(kept(), { position: 23 });
    settleKept(story, { position: 23 });
    // A click that ends a drag moves nothing, so it keeps nothing more.
    click();
    assert.deepEqual(kept(), { position: 23 });
    story.send({ _tag: "ViewChosen", view: "pair" });
    assert.deepEqual(kept(), { view: "pair", position: 23 });
    settleKept(story, { view: "pair", position: 23 });
    story.send({ _tag: "ViewChosen", view: "slider" });
    assert.equal(story.model.position, 23);
    assert.deepEqual(kept(), { position: 23 });
    settleKept(story, { position: 23 });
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
    // What the tab keeps after the latest choice (shot-component.ts, `inspectionOf`).
    const kept = () => inspectionOf(story.model, props());
    // A scale chosen alone keeps the scale alone, so the pair still opens in the view
    // its author names.
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    settleKept(story, { scale: "actual" });
    assert.deepEqual(kept(), { scale: "actual" });
    story.send({ _tag: "ScaleChosen", scale: "fit" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    settleKept(story, {});
    assert.deepEqual(kept(), {});
    story.send({ _tag: "ViewChosen", view: "pair" });
    settleKept(story, { view: "pair" });
    story.send({ _tag: "OutlinesChanged", outlines: true });
    settleKept(story, { view: "pair", outlines: true });
    story.send({ _tag: "FullFrameChanged", full: true });
    settleKept(story, { view: "pair", full: true, outlines: true });
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    const saved = kept();
    assert.deepEqual(saved, {
      view: "pair",
      scale: "actual",
      full: true,
      outlines: true,
    });
    settleKept(story, saved);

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
    // Where the author names the view the reader chose, the tab keeps only the choices
    // that still differ.
    assert.deepEqual(inspectionOf(again.model, props(saved, "pair")), {
      scale: "actual",
      full: true,
      outlines: true,
    });
    // What the tab holds that reads as no inspection, or nothing, opens the pair as
    // its author says.
    for (const unreadable of ["not an inspection", { view: "sideways" }, {}, null]) {
      const opened = yield* Story.make(Shot, props(unreadable));
      opened.keepPending("capture");
      assert.deepEqual([opened.model.view, opened.model.scale], ["slider", "fit"]);
    }
  }).pipe(Effect.scoped, Effect.runSync));

test("readAttributes parses space-separated focus and ignores invalid values", () => {
  const attrs = {
    alt: "Comparison",
    before: "/media/a.png",
    after: "/media/b.png",
    density: "2",
  };
  assert.deepEqual(readAttributes({ ...attrs, focus: "10 20.5 300 150" }).metadata, {
    pixelRatio: 2,
    focus: { x: 10, y: 20.5, width: 300, height: 150 },
  });
  for (const invalid of ["10 20 300", "-1 20 300 150", "10 20 0 150", "a b c d"])
    assert.equal(
      readAttributes({ ...attrs, focus: invalid }).metadata.focus,
      undefined,
      invalid,
    );
  assert.equal(readAttributes(attrs).metadata.focus, undefined);
});

test("readAttributes resolves optional before-label and after-label with default fallbacks", () => {
  const base = {
    alt: "Comparison",
    before: "/media/a.png",
    after: "/media/b.png",
  };
  assert.deepEqual(readAttributes(base).labels, { before: "Before", after: "After" });
  assert.deepEqual(
    readAttributes({
      ...base,
      "before-label": "Current (1920×720)",
      "after-label": "Proposed: 50dvh + 1120px",
    }).labels,
    { before: "Current (1920×720)", after: "Proposed: 50dvh + 1120px" },
  );
});

test("lf-shot draws a Comment button when live on the page and issues ComposeThread on press", () =>
  Effect.gen(function* () {
    const commentLocator = Locator.attr("aria-label", "Comment");
    const start = (extra = {}, commentable = true) => {
      const scene = HtmlScene.start(Shot, { ...props(), ...extra });
      scene.shared(Commentable, commentable);
      scene.shared(InKeyScope, false);
      scene.shared(ScopeBindings, {});
      scene.shared(AdvertisesKeys, true);
      return scene;
    };

    const live = start();
    assert.equal(live.all(commentLocator).length, 1);

    // Omitted when not commentable, inside an exhibit, or in a thread message.
    assert.equal(start({}, false).all(commentLocator).length, 0);
    assert.equal(start({ exhibit: true }, true).all(commentLocator).length, 0);
    assert.equal(start({ surface: "message" }, true).all(commentLocator).length, 0);

    const story = yield* Story.make(Shot, props());
    story.keepPending("capture");
    story.send({ _tag: "PressedComment" });
    story.expectExact(ComposeThread.make({})).resolve(ComposeThread, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
