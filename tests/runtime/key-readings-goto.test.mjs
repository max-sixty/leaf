/* Select mode's way out (annotations/composing/page-search.js) says where it
   goes as search opens over the hints, read and pressed through the keyboard the
   document's root hosts (dom/keyboard/keyboard.js). Go-to's and the hint session's keys
   are go-to-keys.test.mjs's and hint-session.test.mjs's. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./boot.mjs";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import {
  PageFinder,
  PageSearchAsks,
  PickerKeys,
  pickerLayer,
} from "/runtime/annotations/composing/page-search.js";
import { SelectMode } from "/runtime/annotations/composing/select-mode.js";
import { PageModes } from "/runtime/dom/page-modes.js";
import { AnchorTravel } from "/runtime/features/anchor-travel.js";
import { handKey } from "/runtime/base/field-keys.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";
import { Layer } from "/vendor/effect-ui.js";
import { viewChannel } from "/runtime/panel/panel-events.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { PageWalk } from "/runtime/readings/passages.js";
import "./first-answer.mjs";

// The widgets a page declares, which its targets are read by.
adoptRegistry(
  JSON.parse(
    readFileSync(
      new URL("../../packages/default/registry.json", import.meta.url),
      "utf8",
    ),
  ),
);

test("Select mode's way out says where it goes as search opens over the hints", async (t) => {
  // The channel search's asks go by, which the application provides (application.js).
  t.after(provideDocumentLayer(document, viewChannel(PageSearchAsks)));
  const modes = getService(PageModes);
  // The keyboard as the document's root hosts it, with the picker's keys as the chrome
  // draws them.
  const keys = await hostKeyboard(
    t,
    PickerKeys,
    pickerLayer.pipe(
      Layer.provide(PageFinder.layer.pipe(Layer.provideMerge(SelectMode.layer))),
      Layer.provide(
        Layer.mergeAll(
          Notifications.layer(() => false),
          Layer.succeed(PageModes, modes),
          Layer.succeed(PageWalk, getService(PageWalk)),
          Layer.succeed(PageSearchAsks, getService(PageSearchAsks)),
          Layer.succeed(AnchorTravel, /** @type {any} */ ({})),
        ),
      ),
      Layer.provide(documentRuntime.layer),
    ),
  );
  pageScriptsRan.set(true);
  t.after(async () => {
    modes.leaveAll();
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
  assert.equal(wayOut(), "back to hints");
  assert.equal(await pressed("Escape"), true);
  assert.equal(wayOut(), "exit Select mode");
});
