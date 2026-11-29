import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Shot } from "../../packages/default/widgets/shot-component.js";

const metadata = { pixelRatio: 2, focus: undefined };
const attrs = (after = "/after.png") => ({
  alt: "Changed controls",
  sources: { before: "/before.png", after },
  metadata,
});
const props = () => ({
  host: document.createElement("lf-shot"),
  attributes: attrs(),
  opening: "slider",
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
    const request = (attributes) => {
      story.send({ _tag: "AttributesRead", attributes });
      const load = command("LoadShotCapture");
      const capture = captureOf(load.args.request);
      story.resolve(load, { _tag: "CaptureLoaded", capture });
      return capture;
    };
    const outgoing = request(attrs());
    story.resolve(command("CompareShotCapture"), {
      _tag: "CaptureRead",
      capture: outgoing,
      reading,
    });

    story.send({ _tag: "ViewChosen", view: "pixels" });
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

    const incoming = request(attrs("/revised.png"));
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
    const press = () => story.send({ _tag: "DividerPressed", handle: null });
    const click = () => story.send({ _tag: "SliderClicked" });
    press();
    click();
    assert.equal(story.model.position, 100);
    press();
    click();
    assert.equal(story.model.position, 0);
    press();
    story.send({ _tag: "DividerRead", position: 23 });
    click();
    story.send({ _tag: "ViewChosen", view: "pair" });
    story.send({ _tag: "ViewChosen", view: "slider" });
    assert.equal(story.model.position, 23);
  }).pipe(Effect.scoped, Effect.runSync));
