import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { AsyncResult, Component, Effect } from "/vendor/effect-ui.js";
import { Tell } from "/runtime/effect-widget.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import { ThreadMark } from "/runtime/threads.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import {
  choicesOf,
  evidenceOf,
  inspectionOf,
  readAttributes,
  Shot,
  ShotKept,
  WatchName,
} from "../../packages/default/widgets/shot-component.js";

const metadata = { pixelRatio: 2, focus: undefined };
const attrs = (after = "/after.png", facts = metadata) => ({
  alt: "Changed controls",
  sources: { before: "/before.png", after },
  metadata: facts,
});
const props = (opening = "slider", attributes = attrs()) => ({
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
});
const settleKept = (story, expected, owner = props()) => {
  const cmd = ShotKept.set(owner, expected);
  story.expectHas(cmd).resolve(cmd, Component.noop);
  story.shared(ShotKept, expected);
};
const captureOf = ({ sources, metadata }) => ({
  sources,
  metadata,
  urls: sources,
  height: 300,
  widths: { before: 600, after: 600 },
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
      capture: AsyncResult.fail("a screenshot didn’t load"),
      reading: none,
      mask: none,
    }),
    {
      capture: null,
      reading: null,
      mask: null,
      error: "a screenshot didn’t load",
    },
  );
});

test("a pair's reading and mask run lazily on the frames its capture query holds, and a refused pair is reported", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.shared(ShotKept, {});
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
    story.props(props("slider", revised));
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
    story.props(props("slider", second));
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
    story.props(props("slider", attrs("/wide.png")));
    story.loadFailed("capture", "a screenshot didn’t load");
    assert.equal(reads("reading"), null);
    story.send({ _tag: "OutlinesChanged", outlines: false });
    settleKept(story, {});

    // In Scene, Tell reports busy while capture, active reading, or active mask is
    // waiting, and reports failure for a refused pair.
    const busyTells = (view) =>
      Scene.children(view, Tell).filter(({ props }) => props.busy === true);
    const failureTells = (view) =>
      Scene.children(view, Tell)
        .map(({ props }) => props.failure)
        .filter(Boolean);
    const scene = Scene.start(Shot, props("pixels"));
    scene.shared(ShotKept, {});
    scene.shared(ScopeBindings, {});
    scene.shared(AdvertisesKeys, true);
    assert.equal(busyTells(scene.view).length, 1);
    scene.loaded("capture", captureOf(attrs()));
    assert.equal(busyTells(scene.view).length, 1);
    scene.loaded("mask", mask);
    assert.deepEqual(busyTells(scene.view), []);
    scene.props(props("pixels", revised));
    assert.equal(busyTells(scene.view).length, 1);
    scene.loaded("capture", captureOf(revised));
    assert.equal(busyTells(scene.view).length, 1);
    scene.loaded("mask", mask);
    assert.deepEqual(busyTells(scene.view), []);
    for (const side of ["before", "after"])
      scene.expectMount(ReadingRegion({ name: side }));
    scene.expectMount(
      Locator.className("lf-shot-frame-label").pipe(
        Locator.and(Locator.attr("data-lf-shot-state", "before")),
      ),
      WatchName(),
    );
    scene.props(props("pixels", attrs("/wide.png")));
    scene.loadFailed("capture", "a screenshot didn’t load");
    assert.deepEqual(failureTells(scene.view), [
      { reason: "a screenshot didn’t load" },
    ]);

    const outlined = Scene.start(Shot, props());
    outlined.shared(ShotKept, { outlines: true });
    outlined.shared(ScopeBindings, {});
    outlined.shared(AdvertisesKeys, true);
    assert.equal(busyTells(outlined.view).length, 1);
    outlined.loaded("capture", captureOf(attrs()));
    assert.equal(busyTells(outlined.view).length, 1);
    outlined.loaded("reading", reading);
    assert.deepEqual(busyTells(outlined.view), []);
  }).pipe(Effect.scoped, Effect.runSync));

test("the slider toggles its endpoints without undoing a drag or forgetting its position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.shared(ShotKept, {});
    story.keepPending("capture");
    const press = () => story.send({ _tag: "DividerPressed" });
    const click = () => story.send({ _tag: "SliderClicked" });
    press();
    click();
    settleKept(story, { position: 100 });
    press();
    click();
    settleKept(story, { position: 0 });
    press();
    story.send({ _tag: "DividerRead", position: 23 });
    settleKept(story, { position: 23 });
    // A click that ends a drag moves nothing, so it keeps nothing more.
    click().expectNone();
    story.send({ _tag: "ViewChosen", view: "pair" });
    settleKept(story, { view: "pair", position: 23 });
    story.send({ _tag: "ViewChosen", view: "slider" });
    settleKept(story, { position: 23 });
  }).pipe(Effect.scoped, Effect.runSync));

test("a shot keeps each choice that differs from where it opens, and opens in them again", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    story.shared(ShotKept, {});
    story.keepPending("capture");
    /** @param {any} s @param {string} name */
    const pending = (s, name) => {
      const found = s.pending.find(({ command }) => command.name === name);
      assert.ok(found, `expected ${name}`);
      return found.command;
    };
    // A scale chosen alone keeps the scale alone, so the pair still opens in the view
    // its author names.
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    settleKept(story, { scale: "actual" });
    story.send({ _tag: "ScaleChosen", scale: "fit" });
    settleKept(story, {});
    story.send({ _tag: "ViewChosen", view: "pair" });
    settleKept(story, { view: "pair" });
    story.send({ _tag: "OutlinesChanged", outlines: true });
    settleKept(story, { view: "pair", outlines: true });
    story.send({ _tag: "FullFrameChanged", full: true });
    story.resolve(pending(story, "ReadShotFit"), { _tag: "FitRead", fit: 0.5 });
    settleKept(story, { view: "pair", full: true, outlines: true });
    story.send({ _tag: "ScaleChosen", scale: "actual" });
    const saved = {
      view: "pair",
      scale: "actual",
      full: true,
      outlines: true,
    };
    settleKept(story, saved);

    // The same shot mounted again, as a thread view that opens again mounts it, opens
    // in what the tab kept.
    const again = Scene.start(Shot, props());
    again.shared(ShotKept, saved);
    again.shared(ScopeBindings, {});
    again.shared(AdvertisesKeys, true);
    again
      .expect(Locator.className("lf-shotview"))
      .toHaveAttribute("data-lf-shot-mode", "pair");
    again
      .expect(Locator.className("lf-shotview"))
      .toHaveAttribute("data-lf-shot-scale", "actual");
    assert.deepEqual(choicesOf(props("pair"), { scale: "actual" }), {
      view: "pair",
      scale: "actual",
      full: false,
      outlines: false,
      position: 50,
    });
    // Where the author names the view the reader chose, the tab keeps only the choices
    // that still differ.
    assert.deepEqual(inspectionOf(choicesOf(props("pair"), saved), props("pair")), {
      scale: "actual",
      full: true,
      outlines: true,
    });
    // What the tab holds that reads as no inspection, or nothing, opens the pair as
    // its author says.
    const key = JSON.stringify(["unreadable-shot", "kept", "inspection"]);
    try {
      for (const unreadable of ["not an inspection", { view: "sideways" }, {}, null]) {
        sessionStorage.setItem(key, JSON.stringify(unreadable));
        documentRuntime.registry.refresh(ShotKept.family({ id: "unreadable-shot" }));
        const kept = readAtom(ShotKept.family({ id: "unreadable-shot" }));
        assert.deepEqual(kept, {});
        const opened = choicesOf(props(), kept);
        assert.deepEqual([opened.view, opened.scale], ["slider", "fit"]);
      }
    } finally {
      sessionStorage.removeItem(key);
    }
  }).pipe(Effect.scoped, Effect.runSync));

test("readAttributes parses space-separated focus", () => {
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

test("lf-shot seats ThreadMark in its toolbar when live on the page", () => {
  const start = (extra = {}) => {
    const scene = Scene.start(Shot, { ...props(), ...extra });
    scene.shared(ShotKept, {});
    scene.shared(ScopeBindings, {});
    scene.shared(AdvertisesKeys, true);
    return scene;
  };

  const live = start();
  assert.deepEqual(
    Scene.children(live.view, ThreadMark).map(({ props: p }) => p),
    [{ class: "lf-shot-comment" }],
  );

  // Omitted inside an exhibit or in a thread message.
  assert.equal(Scene.children(start({ readonly: true }).view, ThreadMark).length, 0);
  assert.equal(
    Scene.children(start({ surface: "message" }).view, ThreadMark).length,
    0,
  );
});
