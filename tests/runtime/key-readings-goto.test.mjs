/* The keys of the page's armed stances follow their owners' state through `get`, with no
   paint of the keys: the reactions list's scope (annotations/reactions.js) stands on the
   list while it is open, and the target picker's way out (annotations/composing/
   target-picker.js) says where it goes as search opens over the hints. Each case follows
   a reading through a mounted atom, as an element's reflection does, and changes the
   state through the owner's own press; the picker's is read and pressed through the
   keyboard the document's root hosts (dom/keyboard/keyboard.js). Go-to's and the hint session's are go-to-keys.test.mjs's and
   hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import {
  Atom,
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
import {
  dispatchKey,
  innermostStance,
  userIn,
} from "/runtime/dom/keyboard/dispatch.js";
import { pageScopes } from "/runtime/dom/keyboard/register.js";
import { titleOf, word } from "/runtime/dom/keyboard/bindings.js";
import { reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { createReactionController } from "/runtime/annotations/reactions.js";
import { createTargetPicker } from "/runtime/annotations/composing/target-picker.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";

applicationState.setPhase("ready");
const { registry } = documentRuntime;

// `read` as a mounted atom follows it, as an element's reflection does, and its value
// after a pass that reads what moved.
function follow(t, read) {
  const atom = Atom.make(read);
  t.after(registry.mount(atom));
  return () => {
    reflectKeys();
    return registry.get(atom);
  };
}

const press = (key) =>
  dispatchKey(new window.KeyboardEvent("keydown", { key, cancelable: true }));

test("the stance a reading follows includes one declared after it began", async (t) => {
  const { pageScope } = await import("/runtime/dom/keyboard/register.js");
  const stance = follow(t, (get) => innermostStance(get)?.scope.title ?? null);
  assert.equal(stance(), null);
  // As a capture declares its scope once its module loads.
  const remove = pageScope("region capture", {
    title: "Probe stance",
    at: () => true,
    rows: [
      {
        id: "probe.stance.leave",
        title: "leave",
        keys: ["Escape"],
        exit: true,
        touch: false,
        run: () => {},
      },
    ],
  });
  t.after(remove);
  assert.equal(stance(), "Probe stance");
});

test("the reactions' scope stands on the list while it is open", (t) => {
  const trigger = document.createElement("button");
  const surface = document.createElement("div");
  const palette = document.createElement("span");
  // happy-dom has no popovers; the list's showing and hiding is the platform's.
  palette.showPopover = palette.hidePopover = () => {};
  surface.append(trigger, palette);
  document.body.append(surface);
  t.after(() => surface.remove());
  const reactions = createReactionController({
    response: { fabAnchorAt: () => null, showFab: () => {} },
  });
  const list = reactions.registerReactSurface(surface, { palette, trigger });
  t.after(() => list.close());
  const react = pageScopes().find((scope) => scope.title === "With reactions open");
  const standsOn = follow(t, (get) =>
    userIn(get, react) ? word(get, react.root) : null,
  );

  assert.equal(standsOn(), null);
  list.toggle();
  assert.equal(standsOn(), surface);
  list.close();
  assert.equal(standsOn(), null);
});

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
