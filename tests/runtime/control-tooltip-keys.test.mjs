/* The keys a control's tooltip names (document-root.js, `TooltipReading`): those that run
   the command it names where the user is now, read from the keyboard's reading. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { getService } from "/runtime/base/document-context.js";
import { spell } from "/runtime/dom/keyboard/bindings.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { TooltipReading } from "/runtime/lib/tooltip.js";
import { hostKeyboard, scopeOn, settled } from "./keyboard-host.mjs";

test("a control's tooltip shows the keys that reach it: its own drawing's and the page's", async (t) => {
  await hostKeyboard(t);
  // Two drawings, as two threads drawn at once, each offering Resolve on `r` in its own
  // scope, and the page's own command beside them.
  const drawing = (name) => {
    const section = document.createElement("section");
    const resolve = document.createElement("button");
    resolve.setAttribute("data-lf-command", "thread.resolution.resolve");
    const fold = document.createElement("button");
    fold.setAttribute("data-lf-command", "page.fold");
    section.append(resolve, fold);
    document.body.append(section);
    const withdraw = scopeOn(
      section,
      name,
      [{ command: "thread.resolution.resolve", keys: ["r"] }],
      () => {},
    );
    t.after(() => {
      withdraw();
      section.remove();
    });
    return { resolve, fold };
  };
  t.after(
    declareKeys(
      Atom.make(() => [
        {
          scope: "page",
          title: null,
          stands: "page",
          rows: [{ command: "page.fold", title: "fold", keys: ["."], does: "runs" }],
        },
      ]),
      () => {},
    ),
  );
  const here = drawing("test:here");
  const other = drawing("test:other");
  here.resolve.focus();
  await settled();
  const { keys } = getService(TooltipReading);
  assert.deepEqual(keys(here.resolve), [[spell("r")]]);
  assert.deepEqual(keys(other.resolve), []);
  assert.deepEqual(keys(other.fold), [[spell(".")]]);
  // A button says Enter presses it; with the caret in a box beside it, Enter sends the
  // box, which presses nothing of the button's.
  here.resolve.setAttribute("aria-keyshortcuts", "Enter Space");
  const box = document.createElement("textarea");
  document.body.append(box);
  const withdraw = scopeOn(
    box,
    "test:box",
    [{ command: "text.send", keys: ["Enter"] }],
    () => {},
  );
  t.after(() => {
    withdraw();
    box.remove();
  });
  box.focus();
  await settled();
  assert.deepEqual(keys(here.resolve), []);
});
