/* Who counts as reading the page (transport/person-reading.js): what the page sends as
   the user's attention waits on this one answer. */
import assert from "node:assert/strict";
import test from "node:test";
import { Layer } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { personIsReading, personSeesPage } from "/runtime/transport/person-reading.js";

test("a person reads a page they have in front of them, and a script reads none", (t) => {
  const reading = {
    webdriver: false,
    active: true,
    visibility: "visible",
    focused: true,
  };
  /** @param {object} object @param {string} name @param {() => unknown} get */
  const stand = (object, name, get) => {
    Object.defineProperty(object, name, { configurable: true, get });
    t.after(() => Reflect.deleteProperty(object, name));
  };
  stand(navigator, "webdriver", () => reading.webdriver);
  stand(document, "visibilityState", () => reading.visibility);
  stand(document, "hasFocus", () => () => reading.focused);
  t.after(
    provideDocumentLayer(
      document,
      Layer.succeed(
        ServerClient,
        /** @type {any} */ ({ sessionIsActive: () => reading.active }),
      ),
    ),
  );
  /** @param {Partial<typeof reading>} change */
  const answers = (change) => {
    const before = { ...reading };
    Object.assign(reading, change);
    const said = [personSeesPage(), personIsReading()];
    Object.assign(reading, before);
    return said;
  };

  assert.deepEqual(answers({}), [true, true]);
  // The window beside the terminal the user types into: on screen, not being read.
  assert.deepEqual(answers({ focused: false }), [true, false]);
  assert.deepEqual(answers({ visibility: "hidden" }), [false, false]);
  // A visitor to leaf.page who has done nothing yet.
  assert.deepEqual(answers({ active: false }), [false, false]);
  // The browser an agent opens to check its work, focused and on screen as it is.
  assert.deepEqual(answers({ webdriver: true }), [false, false]);
});
