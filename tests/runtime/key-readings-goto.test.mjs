/* The target picker's way out (annotations/composing/target-picker.js) says where it
   goes as search opens over the hints, read and pressed through the keyboard the
   document's root hosts (dom/keyboard/keyboard.js). Go-to's and the hint session's keys
   are go-to-keys.test.mjs's and hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import {
  BrowserHost,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { createTargetPicker } from "/runtime/annotations/composing/target-picker.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";

applicationState.setPhase("ready");
const { registry } = documentRuntime;

test("the target picker's way out says where it goes as search opens over the hints", async (t) => {
  // The keyboard as the document's root hosts it.
  const Root = Html.component({
    name: "Root",
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: {}, view: (h) => Keys(h, { key: "keys" }) });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Root.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  setAnchoringReady(true);
  const control = () => document.createElement("button");
  const picker = createTargetPicker({
    commentOnTarget: () => {},
    updateFab: () => {},
    readTargets: () => [],
    armChanged: () => {},
    searchPanel: { previous: control(), next: control(), present: () => {} },
  });
  t.after(async () => {
    picker.closeTargetPicker();
    setAnchoringReady(false);
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await settled();
  // What Escape does next, as the reading names it.
  const wayOut = () => {
    const reading = keyReading((atom) => registry.get(atom))?.reading;
    const closes = reading?.closes;
    return closes
      ? reading.commands.find(
          ({ at }) => at.scope === closes.scope && at.command === closes.command,
        )?.title
      : null;
  };
  const pressed = async (key) => {
    const taken = hearKey(
      new window.KeyboardEvent("keydown", { key, cancelable: true }),
    );
    await settled();
    return taken;
  };

  assert.equal(await pressed("s"), true);
  assert.equal(wayOut(), "close picker");
  assert.equal(await pressed("/"), true);
  assert.equal(wayOut(), "back to hints");
  assert.equal(await pressed("Escape"), true);
  assert.equal(wayOut(), "close picker");
});
