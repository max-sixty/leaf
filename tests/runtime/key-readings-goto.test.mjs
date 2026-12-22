/* Select mode's way out (annotations/composing/select-mode.js) says where it
   goes as search opens over the hints, read and pressed through the keyboard the
   document's root hosts (dom/keyboard/keyboard.js). Go-to's and the hint session's keys
   are go-to-keys.test.mjs's and hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import {
  PageSearchAsks,
  PickerKeys,
  SelectMode,
  createSelectMode,
  pickerLayer,
} from "/runtime/annotations/composing/select-mode.js";
import { handKey } from "/runtime/base/field-keys.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";
import { Layer } from "/vendor/effect-ui.js";
import { viewChannel } from "/runtime/panel/panel-events.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Notifications } from "/runtime/transport/notifications.js";

applicationState.setPhase("ready");

test("Select mode's way out says where it goes as search opens over the hints", async (t) => {
  const control = () => document.createElement("button");
  const picker = createSelectMode({
    commentOnTarget: () => {},
    updateBox: () => {},
    readTargets: () => [],
    armChanged: () => {},
    searchPanel: { previous: control(), next: control(), present: () => {} },
  });
  // The channel search's asks go by, which the application provides (application.js).
  t.after(provideDocumentLayer(document, viewChannel(PageSearchAsks)));
  // The keyboard as the document's root hosts it, with the picker's keys as the chrome
  // draws them.
  const keys = await hostKeyboard(
    t,
    PickerKeys,
    pickerLayer.pipe(
      Layer.provide(Layer.succeed(SelectMode, picker)),
      Layer.provide(Notifications.layer(() => false)),
      Layer.provide(documentRuntime.layer),
    ),
  );
  pageScriptsRan.set(true);
  t.after(async () => {
    picker.closeSelectMode();
    pageScriptsRan.set(false);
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
    const taken = handKey(
      new window.KeyboardEvent("keydown", { key, cancelable: true }),
    );
    await settled();
    return taken;
  };

  assert.equal(await pressed("s"), true);
  assert.equal(wayOut(), "exit Select mode");
  assert.equal(await pressed("/"), true);
  assert.equal(wayOut(), "back to all targets");
  assert.equal(await pressed("Escape"), true);
  assert.equal(wayOut(), "exit Select mode");
});
