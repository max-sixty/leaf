/* A key pressed at a control the user has scrolled out of sight lets go of it first and
   acts from the page; typing and Escape keep the control (panel/page-keys/controller.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { capturedKeys } from "../../browser/runtime/panel/page-keys/controller.js";
import { focused } from "../../browser/runtime/dom/focus.js";
import { startScroll } from "../../browser/runtime/dom/scrolling.js";
import { readAtom } from "../../browser/runtime/base/state-atom.js";
import { hostKeyboard, scopeOn } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";
import { Effect, Layer, Scope } from "/vendor/effect-ui.js";

const boot = useBoot();

// jsdom lays nothing out, so no point of the window shows a block to read.
document.elementsFromPoint = () => [];

// The keys Leaf hears in capture, for the file's length, as a page's root holds them.
Effect.runSync(Layer.buildWithScope(capturedKeys, Scope.makeUnsafe()));
// Whether the key's default survived, as `dispatchEvent` reports it, once what the
// press asked for has run.
/** @param {Element} target @param {string} key */
const press = async (target, key) => {
  const survived = target.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await settled();
  return survived;
};
/** @param {HTMLElement} element */
const focus = async (element) => {
  element.focus();
  await settled();
};
/** @param {Element} element @param {number} top */
const standAt = (element, top) => {
  startScroll(document.documentElement);
  element.getBoundingClientRect = () => new DOMRect(0, top, 100, 20);
};
const away = innerHeight + 500;

test("a key at a control the user scrolled away from lets go of it first", async (t) => {
  await hostKeyboard(t, undefined, undefined, undefined, boot.context);
  const widget = document.createElement("section");
  widget.tabIndex = 0;
  const radio = Object.assign(document.createElement("input"), { type: "radio" });
  const field = document.createElement("input");
  document.body.append(widget, radio, field);
  /** @type {string[]} */
  const runs = [];
  /** @param {string} said */
  const ran = (said) => () => runs.push(said);
  const withdrawn = [
    scopeOn(
      widget,
      "test:widget",
      [
        { command: "probe.choose", keys: ["2"] },
        { command: "probe.close", keys: ["Escape"] },
      ],
      (command) => runs.push(command === "probe.choose" ? "2" : "Esc"),
    ),
    scopeOn(
      field,
      "test:field",
      [{ command: "probe.send", keys: ["Enter"] }],
      ran("send"),
    ),
    scopeOn(
      document.body,
      "test:page",
      [{ command: "probe.page", keys: ["Enter"] }],
      ran("page"),
    ),
  ];
  // What a widget's own listener on its control, and a page's on the document, hear.
  /** @type {string[]} */
  const heard = [];
  widget.addEventListener("keydown", (ev) => heard.push(`widget ${ev.key}`));
  /** @param {KeyboardEvent} ev */
  const pageHears = (ev) => heard.push(`page ${ev.key}`);
  document.addEventListener("keydown", pageHears);
  try {
    await focus(widget);
    standAt(widget, 0);
    await press(widget, "2");
    assert.equal(focused(readAtom), widget);
    standAt(widget, away);
    // Escape takes its own step at the control.
    await press(widget, "Escape");
    assert.equal(focused(readAtom), widget);
    // The key that lets go reaches no listener past the document's capture, and Leaf's
    // own command for it runs. In sight, `2` and Escape reached the widget's own
    // listener, then Leaf's command for them, and stopped there. Only a key the browser dispatches is heard with the reading
    // of where the let-go left the user, so a browser test presses the widget's digit
    // there (test_a_key_at_a_control_scrolled_away_acts_from_what_the_user_reads).
    await press(widget, "Enter");
    assert.notEqual(focused(readAtom), widget, "a key acted at a control out of sight");
    assert.deepEqual(heard, ["widget 2", "widget Escape"]);
    // Back in view, the control is no longer where the user is, so `2` is the page's.
    standAt(widget, 0);
    await press(document.body, "2");
    // Focused there again, the same key reaches the widget's listener before Leaf's
    // command.
    await focus(widget);
    await press(widget, "Enter");
    assert.deepEqual(heard.slice(2), ["page 2", "widget Enter"]);
    // The browser moves a radio's choice at the control the key was aimed at, wherever
    // focus has gone, so the let-go withholds it.
    await focus(radio);
    standAt(radio, away);
    assert.equal(
      await press(radio, "ArrowDown"),
      false,
      "an unseen radio took its arrow",
    );
    assert.notEqual(focused(readAtom), radio);
    // A field keeps its keys out of sight, since typing brings its box back.
    await focus(field);
    standAt(field, away);
    await press(field, "Enter");
    assert.equal(focused(readAtom), field);
    assert.deepEqual(runs, ["2", "Esc", "page", "page", "send"]);
  } finally {
    document.removeEventListener("keydown", pageHears);
    for (const withdraw of withdrawn) withdraw();
    widget.remove();
    radio.remove();
    field.remove();
  }
});
