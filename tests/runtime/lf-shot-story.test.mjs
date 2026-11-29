import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  inspectionKey,
  savedInspection,
  Shot,
} from "../../packages/default/widgets/shot-component.js";

const metadata = { pixelRatio: 2, focus: undefined };
const attrs = (after = "/after.png") => ({
  alt: "Changed controls",
  sources: { before: "/before.png", after },
  metadata,
});
const host = Equal.byReferenceUnsafe(document.createElement("lf-shot"));
host.id = "pair";
const props = (saved = null, opening = "slider") => ({
  host,
  attributes: attrs(),
  opening,
  saved,
  optionsId: "shot-options",
  reservedWidth: 600,
  reservedHeight: 300,
});
const captureOf = (request) => ({
  request,
  urls: request.pair.sources,
  width: 600,
  height: 300,
});
const reading = { width: 600, height: 300, regions: [], description: "Changed" };

test("a screenshot keeps its current reading until the replacement's mask is ready", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    const command = (name) => {
      const pending = story.pending.find(({ command }) => command.name === name);
      assert.ok(pending, `expected ${name}`);
      return pending.command;
    };
    const loaded = () => {
      const load = command("LoadShotCapture");
      const capture = captureOf(load.args.request);
      story.resolve(load, { _tag: "CaptureLoaded", capture });
      return capture;
    };
    const outgoing = loaded();
    assert.deepEqual(outgoing.request.pair.sources, attrs().sources);
    story.resolve(command("CompareShotCapture"), {
      _tag: "CaptureRead",
      capture: outgoing,
      reading,
    });

    story.send({ _tag: "ViewChosen", view: "pixels" });
    story.resolve(KeepInTab, Component.noop);
    const oldMask = {
      url: "data:image/png;base64,b2xk",
      paper: { color: "#fff", scheme: "light" },
    };
    story.resolve(command("DrawShotMask"), {
      _tag: "MaskReady",
      capture: outgoing,
      evidence: null,
      mask: oldMask,
    });

    story.send({ _tag: "AttributesRead", attributes: attrs("/revised.png") });
    const incoming = loaded();
    story.resolve(command("CompareShotCapture"), {
      _tag: "CaptureRead",
      capture: incoming,
      reading,
    });
    const encode = command("DrawShotMask");
    assert.equal(story.model.capture.urls.after, "/after.png");
    assert.equal(story.model.mask.url, oldMask.url);

    const replacement = { ...oldMask, url: "data:image/png;base64,bmV3" };
    story.resolve(encode, {
      _tag: "MaskReady",
      capture: incoming,
      evidence: { capture: incoming, reading },
      mask: replacement,
    });
    assert.equal(story.model.capture.urls.after, "/revised.png");
    assert.equal(story.model.mask.url, replacement.url);
  }).pipe(Effect.scoped, Effect.runSync));

test("the slider toggles its endpoints without undoing a drag or forgetting its position", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    const load = story.pending[0].command;
    assert.equal(load.name, "LoadShotCapture");
    // Each message that moves the divider or the view keeps the inspection for the tab.
    const send = (message) =>
      story.keepPending(load).send(message).resolve(KeepInTab, Component.noop);
    const press = () =>
      story.keepPending(load).send({ _tag: "DividerPressed", onHandle: false });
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
    story.keepPending(load).send({ _tag: "SliderClicked" });
    send({ _tag: "ViewChosen", view: "pair" });
    send({ _tag: "ViewChosen", view: "slider" });
    assert.equal(story.model.position, 23);

    const capture = captureOf(load.args.request);
    story.resolve(load, { _tag: "CaptureLoaded", capture });
    const compare = story.pending[0].command;
    assert.equal(compare.name, "CompareShotCapture");
    story.resolve(compare, { _tag: "CaptureRead", capture, reading });
  }).pipe(Effect.scoped, Effect.runSync));

test("a shot keeps each choice that differs from where it opens, and opens in them again", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Shot, props());
    const load = story.pending[0].command;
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
    story.keepPending(load).send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    assert.deepEqual(savedInspection(kept()), { scale: "actual" });
    story.keepPending(load).send({ _tag: "ScaleChosen", scale: "fit" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    assert.equal(kept(), null);
    story.keepPending(load).send({ _tag: "ViewChosen", view: "pair" });
    kept();
    story.keepPending(load).send({ _tag: "OutlinesChanged", outlines: true });
    kept();
    story.keepPending(load).send({ _tag: "FullFrameChanged", full: true });
    kept();
    story.keepPending(load).send({ _tag: "ScaleChosen", scale: "actual" });
    story.resolve(pending(story, "HtmlCommand.focus"), Component.noop);
    const saved = savedInspection(kept());
    assert.deepEqual(saved, {
      view: "pair",
      scale: "actual",
      full: true,
      outlines: true,
    });
    story.resolve(load, Component.noop);

    // The same shot mounted again, as a thread view that opens again mounts it, opens
    // in what the tab kept.
    const again = yield* Story.make(Shot, props(saved));
    assert.deepEqual(
      [again.model.view, again.model.scale, again.model.full, again.model.outlines],
      ["pair", "actual", true, true],
    );
    again.resolve(pending(again, "LoadShotCapture"), Component.noop);
    const authored = yield* Story.make(Shot, props({ scale: "actual" }, "pair"));
    assert.deepEqual([authored.model.view, authored.model.scale], ["pair", "actual"]);
    authored.resolve(pending(authored, "LoadShotCapture"), Component.noop);
    assert.equal(savedInspection("not json"), null);
    assert.equal(savedInspection(null), null);
  }).pipe(Effect.scoped, Effect.runSync));
