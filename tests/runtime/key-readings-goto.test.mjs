/* The target picker's way out (annotations/composing/target-picker.js) says where it
   goes as search opens over the hints, read and pressed through the keyboard the
   document's root hosts (dom/keyboard/keyboard.js). Go-to's and the hint session's keys
   are go-to-keys.test.mjs's and hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import {
  PickerKeys,
  createTargetPicker,
  pickerLayer,
} from "/runtime/annotations/composing/target-picker.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";
import { Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Notifications } from "/runtime/transport/notifications.js";

applicationState.setPhase("ready");

test("the target picker's way out says where it goes as search opens over the hints", async (t) => {
  // The keyboard as the document's root hosts it, with the picker's keys as the chrome
  // draws them.
  let picker;
  const keys = await hostKeyboard(
    t,
    PickerKeys,
    pickerLayer(() => picker).pipe(
      Layer.provide(Notifications.layer),
      Layer.provide(documentRuntime.layer),
    ),
  );
  setAnchoringReady(true);
  const control = () => document.createElement("button");
  picker = createTargetPicker({
    commentOnTarget: () => {},
    updateFab: () => {},
    readTargets: () => [],
    armChanged: () => {},
    searchPanel: { previous: control(), next: control(), present: () => {} },
  });
  t.after(async () => {
    picker.closeTargetPicker();
    setAnchoringReady(false);
  });
  await settled();
  // What Escape does next, as the reading names it.
  const wayOut = () => {
    const reading = keys();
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
