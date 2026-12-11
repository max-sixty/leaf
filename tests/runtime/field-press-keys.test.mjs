/* The panel's field offers a notice's press by the keys that would make its command now,
   which the command's `when` reads, from the page as well as anywhere else: a `when`
   that reads the page reads its presentation through `get`, so the field's reading
   follows the page as it is presented. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { pageCommand } from "/runtime/dom/keyboard/register.js";
import { createFieldController } from "/runtime/panel/field-controller.js";
import {
  applicationState,
  documentChangesAtom,
  presentDocument,
} from "/runtime/state/semantic-state.js";
import { getService } from "/runtime/base/document-context.js";
import { Notifications } from "/runtime/transport/notifications.js";

applicationState.setPhase("ready");

// A command whose `when` reads an attribute the page sets, as a widget's own does.
const gate = document.createElement("div");
pageCommand({
  id: "reaction.open",
  keys: ["e"],
  touch: false,
  title: "react",
  description: "React to what you stand on",
  when: (get) => (get(documentChangesAtom), gate.hasAttribute("data-open")),
  run: () => {},
});

test("the field offers a notice's press once the page it reads lets the command run", async () => {
  document.body.append(gate);
  const host = document.createElement("div");
  const field = document.createElement("div");
  host.append(field);
  document.body.append(host);
  const none = () => {};
  const fields = createFieldController({
    host,
    field,
    threadActions: {},
    observeFeedback: () => () => {},
    getStatus: () => ({ summaryParts: [] }),
    getTop: () => undefined,
    getTrailLength: () => 0,
    isFolded: () => false,
    hasPointerAtom: Atom.make(false),
    hasActiveSearch: () => false,
    streamSend: none,
    open: none,
    openPageField: none,
    writeOnPage: none,
    whenCommitted: () => Promise.resolve(),
    focusPageField: none,
    onReplySent: none,
  });
  // About the version the page shows, which the field says itself unless the notice
  // offers a press it can make.
  getService(Notifications).notice("Version 2 is the latest", {
    about: "version",
    press: { action: "react", command: "reaction.open", stands: () => true },
  });
  const says = Atom.make((get) => fields.fieldReading(null, null, null, get).says);
  let latest;
  const stop = documentRuntime.registry.subscribe(says, (value) => (latest = value), {
    immediate: true,
  });
  try {
    assert.notEqual(latest, "notice");
    gate.setAttribute("data-open", "");
    await presentDocument();
    assert.equal(latest, "notice");
  } finally {
    stop();
    gate.remove();
    host.remove();
  }
});

test("inputs with a resting pointer do not rebuild the page reading when its offer is unchanged", async () => {
  const host = document.createElement("div");
  const field = document.createElement("div");
  host.append(field);
  document.body.append(host);
  const pointer = createStateAtom(true);
  const none = () => {};
  const fields = createFieldController({
    host,
    field,
    threadActions: {},
    observeFeedback: () => () => {},
    getStatus: () => ({ summaryParts: [] }),
    getTop: () => undefined,
    getTrailLength: () => 0,
    isFolded: () => false,
    hasPointerAtom: pointer.atom,
    hasActiveSearch: () => false,
    streamSend: none,
    open: none,
    openPageField: none,
    writeOnPage: none,
    whenCommitted: () => Promise.resolve(),
    focusPageField: none,
    onReplySent: none,
  });
  let builds = 0;
  const reading = Atom.make((get) => {
    builds += 1;
    return fields.fieldReading(null, null, null, get).end?.word ?? null;
  });
  const stop = documentRuntime.registry.subscribe(reading, none, { immediate: true });
  try {
    assert.equal(builds, 1);
    field.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
    );
    field.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, isPrimary: true }),
    );
    field.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }),
    );
    field.dispatchEvent(new Event("wheel", { bubbles: true }));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(builds, 1);
  } finally {
    stop();
    host.remove();
  }
});
