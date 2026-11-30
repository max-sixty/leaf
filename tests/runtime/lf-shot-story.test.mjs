import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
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
const reading = { width: 600, height: 300, regions: [], description: "Changed" };
const mask = { url: "data:image/png;base64,bmV3", paper: null };

test("a new pair shows once its reading, and in Pixels its mask, has loaded, and a refused pair never shows", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    const shown = () => story.model.shown?.sources.after;
    // The first pair shows as its frames load.
    const first = captureOf(attrs());
    story.loaded("capture", first);
    assert.equal(shown(), "/after.png");
    story.loaded("shownCapture", first).loaded("shownReading", reading);
    story.send({ _tag: "ViewChosen", view: "pixels" });
    story.resolve(KeepInTab, Component.noop);
    const oldMask = { ...mask, url: "data:image/png;base64,b2xk" };
    story.loaded("shownMask", oldMask);

    // A pair the markup names afresh loads beside the one on screen, and in Pixels
    // shows once its reading and its mask have loaded.
    story.props(props(null, "slider", attrs("/revised.png")));
    const revised = captureOf(attrs("/revised.png"));
    story.loaded("capture", revised).loaded("reading", reading);
    assert.equal(shown(), "/after.png");
    story.loaded("mask", mask);
    assert.equal(shown(), "/revised.png");
    story
      .loaded("shownCapture", revised)
      .loaded("shownReading", reading)
      .loaded("shownMask", mask);

    // A refused pair leaves the one on screen.
    story.props(props(null, "slider", attrs("/wide.png")));
    story.loadFailed("capture", "before is 600px wide and after is 1200px");
    assert.equal(shown(), "/revised.png");
    // The refusal is reported as the widget's failure.
    const report = story.pending.find(
      ({ command }) => command.name === "ReportShotRefusal",
    );
    assert.equal(
      report?.command.args.reason,
      "before is 600px wide and after is 1200px",
    );
    story.resolve(report.command, Component.noop);
    // A pair that waits only for its mask shows once Pixels closes.
    story.props(props(null, "slider", attrs("/fixed.png")));
    const fixed = captureOf(attrs("/fixed.png"));
    story.loaded("capture", fixed).loaded("reading", reading).keepPending("mask");
    assert.equal(shown(), "/revised.png");
    story.send({ _tag: "ViewChosen", view: "slider" });
    story.resolve(KeepInTab, Component.noop);
    assert.equal(shown(), "/fixed.png");
    story.loaded("shownCapture", fixed).loaded("shownReading", reading);
  }).pipe(Effect.scoped, Effect.runSync));

test("the first pair gives way before its reading, and new facts for the pair on screen show at once", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    const first = captureOf(attrs());
    story.loaded("capture", first).loaded("shownCapture", first);
    story.keepPending("shownReading");
    // With no reading yet, a new pair shows as its frames load.
    story.props(props(null, "slider", attrs("/revised.png")));
    const revised = captureOf(attrs("/revised.png"));
    story.loaded("capture", revised);
    assert.equal(story.model.shown?.sources.after, "/revised.png");
    story.loaded("shownCapture", revised).loaded("shownReading", reading);

    // A focus restated on the pair on screen shows as its frames load, and keeps its
    // reading.
    const focused = attrs("/revised.png", {
      pixelRatio: 2,
      focus: { x: 0, y: 0, width: 100, height: 50 },
    });
    story.props(props(null, "slider", focused));
    const refocused = { ...captureOf(focused), metadata: focused.metadata };
    story.loaded("capture", refocused);
    assert.deepEqual(story.model.shown?.metadata, focused.metadata);
    story.loaded("shownCapture", refocused);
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
