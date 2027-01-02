/* Who moved the user, and whether they have moved on since.

   dom/focus.js answers both for every owner. Each placement names its cause, and every
   reader of where the user stands hears it. One module keeps the two readings of
   "since": a hold asks whether focus was placed anywhere since it began, since typing in
   the box it holds is the user working there; delayed work asks whether the user did
   anything at all since the gesture that started it. A press leaves the user where they
   stood until it takes focus somewhere, and one on what a tab panel holds, or on a label,
   takes the stops around it away meanwhile. These are asked over
   happy-dom's focus, which moves focus and fires its events as a browser does but lays
   nothing out. */

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { byUser } from "./user-event.mjs";
import { settled } from "./timing.mjs";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";

// Focus the page took before the runtime loaded: a frame the user pressed into while
// the modules loaded.
const before = document.createElement("iframe");
document.body.append(before);
before.focus();
const {
  currentLocationLayer,
  documentHoldsKeys,
  documentHoldsKeysAtom,
  focusDestination,
  focused,
  inputInFrame,
  lastPlace,
  onLocationChange,
  pressedAt,
  pressLed,
  shownFocus,
  steppedOnto,
} = await import("/runtime/dom/focus.js");
const { focusBox, ringBox } = await import("/runtime/dom/focus-box.js");
const { takesLetters, typesText } = await import("/runtime/dom/focus-targets.js");
const { holdFocus } = await import("/runtime/dom/focus-holds.js");
const { returnFocus, landAtReading } =
  await import("/runtime/readings/focus-return.js");
const { onPress, pressing, pressLayer, pressRecords } =
  await import("/runtime/dom/press.js");
const { advertisesKeys } = await import("/runtime/dom/keyboard/bindings.js");
const { retainUserIntent, restrictUserIntent } =
  await import("/runtime/dom/user-intent.js");
const { entryInputCount, inputCount, userInputsLayer } =
  await import("/runtime/dom/user-inputs.js");
const { Atom, Layer } = await import("/vendor/effect-ui.js");
const { openLayer } = await import("./open-layer.mjs");
const { openDocumentFixture } = await import("./document-fixture.mjs");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const runScoped = (layer) => {
  const scope = openLayer(layer);
  return () => scope.close();
};
// The root's hearing of the user, as a page that has drawn has it.
const stopFocus = runScoped(Layer.mergeAll(pressLayer, currentLocationLayer));
// The page's words, which a landing reads.
const core = openDocumentFixture(coreServicesLayer);
let stopInputs = runScoped(userInputsLayer);
after(async () => {
  await stopInputs();
  await core.close();
  await stopFocus();
});

const heard = [];
onLocationChange((node, cause) => heard.push([node, cause]));

// A reading through `get`, kept mounted as a key's predicate is: it answers what a
// one-shot read answers at every step, or it has missed a move.
const following = Atom.make((get) => focused(get));
documentRuntime.registry.subscribe(following, () => {});
const follows = () =>
  assert.equal(documentRuntime.registry.get(following), focused(readAtom));

function scene() {
  document.body.replaceChildren();
  const box = document.createElement("section");
  const first = document.createElement("input");
  const second = document.createElement("input");
  const other = document.createElement("button");
  box.append(first, second);
  document.body.append(box, other);
  heard.length = 0;
  return { box, first, second, other };
}

const key = (target, key = "a", modifiers = {}) =>
  target.dispatchEvent(
    byUser(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        composed: true,
        ...modifiers,
      }),
    ),
  );
const pointer = (type, target, pointerType) =>
  target.dispatchEvent(
    byUser(
      new window.PointerEvent(type, {
        bubbles: true,
        composed: true,
        isPrimary: true,
        button: 0,
        pointerId: 1,
        pointerType,
      }),
    ),
  );
// The mouse button going down, whose default is the browser's focus for the press.
const mousedown = (target) =>
  target.dispatchEvent(
    new window.MouseEvent("mousedown", { bubbles: true, composed: true, button: 0 }),
  );
// The label's click alone, without the platform's activation of its control, which
// happy-dom would run: the tests focus the control themselves, or leave it unfocused.
const click = (target) =>
  target.dispatchEvent(
    byUser(
      new window.MouseEvent("click", {
        bubbles: true,
        composed: true,
        cancelable: true,
        detail: 1,
      }),
    ),
  );
// The readers hear a script's last move once the script ends (dom/focus.js,
// `onLocationChange`), at the microtask checkpoint after it.
const readersHeard = () => Promise.resolve();
// Focus that a frame's own document takes, which reaches this one as no event.
const unheard = (move) => {
  const swallow = (event) => event.stopImmediatePropagation();
  const types = ["focus", "blur", "focusin", "focusout"];
  for (const type of types) window.addEventListener(type, swallow, true);
  try {
    move();
  } finally {
    for (const type of types) window.removeEventListener(type, swallow, true);
  }
};

test("focus held before the runtime loaded is where the user stands", async () => {
  await settled();
  assert.equal(document.activeElement, before);
  assert.equal(focused(readAtom), before);
});

test("a step is answered once the readers have heard it", async () => {
  const { first, other } = scene();
  focusDestination(other, "move");
  await settled();
  // A user's own Tab runs microtasks between `focus` and `focusin`.
  const hold = (event) => event.stopImmediatePropagation();
  window.addEventListener("focusin", hold, true);
  try {
    focusDestination(first, "step");
  } finally {
    window.removeEventListener("focusin", hold, true);
  }
  heard.length = 0;
  let heardFirst = null;
  const answer = steppedOnto(first).then((stepped) => {
    heardFirst = heard.length > 0;
    return stepped;
  });
  assert.equal(await steppedOnto(other), false);
  assert.equal(heardFirst, null);
  first.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
  assert.equal(await answer, true);
  assert.equal(heardFirst, true);
  focusDestination(other, "move");
  assert.equal(await steppedOnto(other), false);
  // A step onto the control they are on is a step, and one a script has blurred since
  // holds nobody.
  focusDestination(other, "step");
  assert.equal(await steppedOnto(other), true);
  other.blur();
  assert.equal(await steppedOnto(other), false);
});

test("a press on a button that takes no focus leaves the user nowhere before its click", async () => {
  const { first, other } = scene();
  focusDestination(first, "move");
  pointer("pointerdown", other);
  mousedown(other);
  // Safari focuses no button, so focus leaves for nowhere.
  first.blur();
  await settled();
  pointer("pointerup", other, "mouse");
  let stood = null;
  other.addEventListener("click", () => (stood = focused(readAtom)), { once: true });
  click(other);
  assert.equal(stood, document.body);
  await settled();
});

test("a hand-back waiting a frame for its place is no landing on the page", async () => {
  const { onLanding } = await import("/runtime/dom/focus-layers.js");
  const { first, second } = scene();
  const landings = [];
  const stop = onLanding((at) => landings.push(at));
  try {
    focusDestination(first, "move");
    first.hidden = second.hidden = true;
    returnFocus(second);
    second.hidden = false;
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  } finally {
    stop();
  }
  assert.equal(focused(readAtom), second);
  assert.deepEqual(landings, []);
});

test("a user stays on the control they pressed until they go elsewhere", async () => {
  const { box, first, other } = scene();
  const words = document.createElement("p");
  const inner = document.createElement("button");
  box.append(words, inner);
  // Kept mounted, as the keyboard keeps it.
  const stop = documentRuntime.registry.subscribe(pressedAt, () => {});
  const at = () => readAtom(pressedAt);
  const press = async (target, focuses) => {
    pointer("pointerdown", target);
    if (focuses) focuses.focus();
    else document.activeElement?.blur();
    pointer("pointerup", target);
    click(target);
    await settled();
  };
  first.focus();
  await settled();
  assert.equal(at(), null, "focus alone presses nothing");
  // Safari's button, and one the browser focuses.
  for (const focuses of [null, inner]) {
    await press(inner, focuses);
    assert.equal(at(), inner);
    key(document.activeElement);
    await settled();
    assert.equal(at(), inner, "a key keeps them there");
  }
  // A redraw takes what they pressed, focused or not.
  inner.remove();
  await settled();
  assert.equal(at(), box);
  key(document.body);
  await settled();
  assert.equal(at(), box);
  await press(words);
  assert.equal(at(), null, "words take focus nowhere");
  await press(other);
  assert.equal(at(), other);
  // On a container the press focuses, they are on it.
  box.tabIndex = -1;
  await press(words, box);
  assert.equal(at(), box);
  await press(first, first);
  first.blur();
  await settled();
  assert.equal(at(), first, "a script's blur takes them nowhere else");
  focusDestination(other, "move");
  assert.equal(at(), null, "a placement does");
  await press(first);
  other.focus();
  await settled();
  assert.equal(at(), null, "and so does focus the press didn't bring");
  stop();
});

test("a press outside a popover it closes takes the user where it lands", async () => {
  const { box, other } = scene();
  const popover = document.createElement("div");
  popover.setAttribute("popover", "auto");
  const inside = document.createElement("button");
  popover.append(inside);
  box.append(popover);
  focusDestination(inside, "move");
  await readersHeard();
  heard.length = 0;
  pointer("pointerdown", other);
  // Light dismissal closes the popover before the browser focuses what was pressed.
  popover.style.display = "none";
  mousedown(other);
  other.focus();
  pointer("pointerup", other, "mouse");
  click(other);
  await settled();
  assert.deepEqual(heard, [[other, "press"]]);
  assert.equal(lastPlace().from, null);
});

test("a placement on the control the user is on is a newer word than a waiting hold", async () => {
  const { box, first } = scene();
  const dialog = document.createElement("dialog");
  const inside = document.createElement("button");
  dialog.append(inside);
  box.append(dialog);
  dialog.show();
  focusDestination(inside, "move");
  const restore = holdFocus(box);
  dialog.close();
  first.focus();
  await readersHeard();
  heard.length = 0;
  returnFocus(first);
  const fresh = document.createElement("button");
  box.append(fresh);
  assert.equal(restore(fresh), false);
  await readersHeard();
  assert.equal(focused(readAtom), first);
  assert.deepEqual(heard, []);
});

test("a hand-back whose arrival moves the user on lands them nowhere else", async () => {
  const { first, second, other } = scene();
  first.addEventListener("focus", () => other.focus(), { once: true });
  returnFocus(first, second);
  await settled();
  assert.equal(focused(readAtom), other);
});

test("a move inside a shadow tree focus entered with no event is heard", async () => {
  scene();
  const host = document.createElement("div");
  const one = document.createElement("button");
  const two = document.createElement("button");
  host.attachShadow({ mode: "open" }).append(one, two);
  document.body.append(host);
  await settled();
  unheard(() => focusDestination(one, "move"));
  await settled();
  heard.length = 0;
  // A move within the tree reaches no listener outside it.
  unheard(() => two.focus());
  two.dispatchEvent(new window.FocusEvent("focus", { relatedTarget: one }));
  two.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
  await readersHeard();
  assert.equal(focused(readAtom), two);
  assert.deepEqual(heard, [[two, "move"]]);
});

test("a Tab or a placement into a frame keeps its cause where the browser names the frame late", async () => {
  const { box, first } = scene();
  const frame = document.createElement("iframe");
  box.append(frame);
  // Firefox blurs the window first, and `activeElement` is the frame once that is over.
  first.focus();
  await settled();
  heard.length = 0;
  key(first, "Tab");
  setTimeout(() => unheard(() => frame.focus()));
  window.dispatchEvent(new window.Event("blur"));
  await settled();
  await settled();
  assert.deepEqual(heard, [[frame, "step"]]);
  assert.equal(pressLed(), false);
  // Back from the frame to nothing, which only the window's focus tells.
  heard.length = 0;
  unheard(() => frame.blur());
  window.dispatchEvent(new window.Event("focus"));
  await settled();
  assert.deepEqual(heard, [[null, "move"]]);
});

test("a departing package releases its current location reader", async () => {
  const { first, second } = scene();
  const places = [];
  const stop = onLocationChange((node) => places.push(node));
  focusDestination(first, "move");
  await readersHeard();
  stop();
  focusDestination(second, "move");
  await readersHeard();
  assert.deepEqual(places, [first]);
});

test("text entry distinguishes editors, typeahead and controls that take no letters", () => {
  const cases = [
    ["input", { type: "text" }, true, true],
    ["input", { type: "number" }, true, true],
    ["input", { type: "date" }, true, true],
    ["input", { type: "checkbox" }, false, false],
    ["input", { type: "range" }, false, false],
    ["textarea", {}, true, true],
    ["leaf-text", {}, true, true],
    ["div", { role: "textbox" }, true, true],
    ["div", { role: "searchbox" }, true, true],
    ["div", { contenteditable: "true" }, true, true],
    ["select", {}, false, true],
    ["div", { role: "option" }, false, false],
  ];
  for (const [tag, attributes, text, letters] of cases) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes))
      node.setAttribute(name, value);
    assert.equal(typesText(node), text, node.outerHTML);
    assert.equal(takesLetters(node), letters, node.outerHTML);
  }
  for (const absent of [null, undefined]) {
    assert.equal(typesText(absent), false);
    assert.equal(takesLetters(absent), false);
  }
});

test("a placement reaches every reader with the cause it names", async () => {
  const { first, second, other } = scene();
  await readersHeard();
  heard.length = 0;
  focusDestination(first, "move");
  await readersHeard();
  focusDestination(second, "return");
  await readersHeard();
  focusDestination(other, "step");
  await readersHeard();
  assert.deepEqual(heard, [
    [first, "move"],
    [second, "return"],
    [other, "step"],
  ]);
  assert.throws(() => focusDestination(first), TypeError);
});

test("a control's face is the nearest enclosing focus face, and a ring stands on it while it holds focus", () => {
  const { box, first, second } = scene();
  box.setAttribute("data-lf-focus-face", "");
  first.setAttribute("data-lf-focus-face", "control");
  assert.equal(focusBox(first), box);
  assert.equal(ringBox(first), first);
  focusDestination(first, "move");
  assert.equal(ringBox(first), box);
  assert.equal(focusBox(second), null);
  focusDestination(second, "move");
  assert.equal(ringBox(second), second);
});

test("focus delegation stops at the nearest face, requires explicit opt-in for overlay scrollers, and narrows choice labels", () => {
  const { box, first } = scene();
  box.setAttribute("data-lf-focus-face", "over");
  const inner = document.createElement("div");
  inner.setAttribute("data-lf-focus-face", "");
  const nested = document.createElement("button");
  nested.setAttribute("data-lf-focus-face", "control");
  inner.append(nested);
  box.append(inner);
  assert.equal(focusBox(nested), inner);

  // An overlay face's scroll child only delegates when it opts in with `control`.
  const scroller = document.createElement("div");
  scroller.setAttribute("data-lf-scroll", "");
  box.append(scroller);
  assert.equal(focusBox(scroller), null);
  scroller.setAttribute("data-lf-focus-face", "control");
  assert.equal(focusBox(scroller), box);

  const pane = document.createElement("div");
  pane.setAttribute("data-lf-reading-role", "pane");
  const paneScroller = document.createElement("div");
  paneScroller.setAttribute("data-lf-scroll", "");
  pane.append(paneScroller);
  document.body.append(pane);
  assert.equal(focusBox(paneScroller), pane);

  const label = document.createElement("label");
  const radio = document.createElement("input");
  radio.type = "radio";
  label.append(radio);
  box.append(label);
  assert.equal(focusBox(radio), label);

  const chrome = document.createElement("div");
  chrome.className = "lf-chrome";
  const chromeLabel = document.createElement("label");
  const chromeCheck = document.createElement("input");
  chromeCheck.type = "checkbox";
  chromeLabel.append(chromeCheck);
  chrome.append(chromeLabel);
  document.body.append(chrome);
  assert.equal(focusBox(chromeCheck), null);
  chromeLabel.classList.add("lf-choice");
  assert.equal(focusBox(chromeCheck), chromeLabel);

  first.setAttribute("data-lf-focus-face", "control");
  assert.equal(focusBox(first), box);
});

test("a hold gives way to a placement, not to typing where it holds", () => {
  const { box, first, other } = scene();
  focusDestination(first, "move");
  const typed = holdFocus(box);
  key(first);
  const fresh = document.createElement("input");
  first.replaceWith(fresh);
  assert.equal(typed(fresh), true);
  assert.equal(focused(readAtom), fresh);

  const placed = holdFocus(box);
  focusDestination(other, "move");
  const again = document.createElement("input");
  fresh.replaceWith(again);
  assert.equal(placed(again), false);
  assert.equal(focused(readAtom), other);
});

test("a hold keeps its place across a closing layer's hand-back to its opener", () => {
  const { box, first } = scene();
  const strip = document.createElement("dialog");
  const inside = document.createElement("button");
  strip.append(inside);
  box.append(strip);
  strip.show();
  focusDestination(inside, "move");
  const restore = holdFocus(box);
  // A render takes the strip away, which hands the user back to its opener as it
  // closes, and draws its replacement.
  strip.close();
  first.focus();
  const again = document.createElement("dialog");
  const fresh = document.createElement("button");
  again.append(fresh);
  strip.replaceWith(again);
  again.show();
  assert.equal(restore(fresh), true);
  assert.equal(focused(readAtom), fresh);
});

test("delayed work gives way to any input since its gesture", () => {
  const { first } = scene();
  focusDestination(first, "move");
  const quiet = retainUserIntent();
  assert.equal(quiet(), true);
  const typed = retainUserIntent();
  key(first);
  assert.equal(typed(), false);
});

// A completion hands the user on only while its gesture stands, and the gesture goes on
// from where the handoff left them: a later check asks about that place, and an input
// since the gesture runs no move.
test("a handoff moves the user while its gesture stands, and the gesture goes on from where it landed", () => {
  const { box, first, other } = scene();
  focusDestination(first, "move");
  const intent = retainUserIntent({ source: box });
  assert.equal(
    intent.handoff(() => focusDestination(other, "move")),
    true,
  );
  assert.equal(focused(readAtom), other);
  assert.equal(intent(), true, "the gesture stands where its move landed");
  key(other);
  const moved = [];
  assert.equal(
    intent.handoff(() => moved.push("stale move")),
    false,
  );
  assert.deepEqual(moved, [], "an input since the gesture runs no move");
});

// A nested destination narrows the gesture's availability without taking a newer one.
test("a restricted intent asks its destination and the gesture both", () => {
  const { first } = scene();
  focusDestination(first, "move");
  const intent = retainUserIntent();
  let open = true;
  const restricted = restrictUserIntent(intent, () => open);
  const moved = [];
  assert.equal(restricted(), true);
  assert.equal(restricted.available(), true);
  open = false;
  assert.equal(restricted(), false);
  assert.equal(restricted.available(), false);
  assert.equal(
    restricted.handoff(() => moved.push("move")),
    false,
  );
  open = true;
  key(first);
  assert.equal(restricted(), false, "an input since the gesture supersedes it too");
  assert.deepEqual(moved, []);
});

// A return to an entry's record counts the user's inputs within the entry alone: a step
// Back or Forward, which brings them to it, supersedes no such return, and an act in the
// entry does.
test("a return to an entry's record yields to inputs in the entry, not to a step between entries", () => {
  const { first } = scene();
  focusDestination(first, "move");
  const returning = retainUserIntent({
    count: entryInputCount,
    since: entryInputCount(),
  });
  const gesture = retainUserIntent();
  // A step Back or Forward, as the Navigation API tells it.
  const step = new window.Event("navigate");
  Object.defineProperty(step, "navigationType", { value: "traverse" });
  window.navigation.dispatchEvent(step);
  assert.equal(returning(), true, "a step between entries leaves the return standing");
  assert.equal(gesture(), false, "but supersedes a gesture under way");
  key(first);
  assert.equal(returning(), false);
});

// A send refused after it moved the user onto a thread that a widget draws in its own
// shadow root returns them to the box, as it does where the thread sits in the page.
test("delayed work taken for the page counts a move inside a widget's shadow tree as its own", () => {
  scene();
  const host = document.createElement("div");
  const box = document.createElement("input");
  const thread = document.createElement("section");
  thread.tabIndex = -1;
  host.attachShadow({ mode: "open" }).append(box, thread);
  document.body.append(host);
  focusDestination(box, "move");
  const untouched = retainUserIntent({ source: document.documentElement });
  focusDestination(thread, "move");
  assert.equal(untouched(), true);
  key(thread);
  assert.equal(untouched(), false);
});

test("a placement takes an element of another window as an element", () => {
  // A playground's preview is a same-origin frame, whose elements are instances of its
  // own window's `Element`, not this one's, and its range control puts focus back
  // inside the frame. happy-dom's windows share one `Element`, so the page's own is
  // swapped for another while the field is placed.
  const { first } = scene();
  const own = globalThis.Element;
  globalThis.Element = class Element {};
  try {
    assert.doesNotThrow(() => focusDestination(first, "move"));
  } finally {
    globalThis.Element = own;
  }
  assert.equal(document.activeElement, first);
});

test("a placement on an element that draws no box stands the user on the first it draws", async () => {
  // A link to an author's `<section style="display: contents">`, or an anchored comment box closing
  // on a fact row of `dl.lf-facts`, names an element no engine will focus. The first
  // element it draws that takes focus, through any it holds laid out the same way and
  // past any hidden or disabled, is where its content starts.
  const { box, first, other } = scene();
  const wrapper = document.createElement("div");
  const hidden = document.createElement("button");
  const disabled = document.createElement("button");
  hidden.style.display = "none";
  disabled.disabled = true;
  wrapper.append(hidden, disabled, first);
  box.prepend(wrapper);
  box.style.display = wrapper.style.display = "contents";
  focusDestination(other, "move");
  await readersHeard();
  heard.length = 0;
  assert.equal(focusDestination(box, "move"), first);
  assert.equal(document.activeElement, first);
  await readersHeard();
  assert.deepEqual(heard, [[first, "move"]]);
  // A layer closing on such an element, as the comment box on it does, hands back there.
  focusDestination(other, "move");
  returnFocus(box);
  assert.equal(document.activeElement, first);
});

test("the root's input count hears a wheel, no foreign event and no blur into a child frame, and nothing once its scope closes", () => {
  stopInputs();
  // Native Firefox can call a sandboxed window's wheel listener with a foreign wrapper
  // whose properties are inaccessible and which is not a local Event. Model that
  // browser delivery at the listener, since dispatchEvent itself requires an accessible
  // Event before it can dispatch anything.
  const wheels = [];
  const listen = window.addEventListener;
  window.addEventListener = function (type, handler, options) {
    if (type === "wheel") wheels.push(handler);
    return listen.call(this, type, handler, options);
  };
  const stop = (() => {
    try {
      return runScoped(userInputsLayer);
    } finally {
      window.addEventListener = listen;
    }
  })();
  const before = inputCount();
  try {
    assert.equal(wheels.length, 1);
    window.dispatchEvent(byUser(new window.WheelEvent("wheel")));
    assert.equal(inputCount(), before + 1);
    const foreign = new Proxy(
      {},
      {
        get() {
          throw new Error("Permission denied to access event property");
        },
      },
    );
    assert.doesNotThrow(() => wheels[0](foreign));
    assert.equal(inputCount(), before + 1);
    // Entering a child frame blurs the window while its document still holds input.
    const hasFocus = document.hasFocus;
    document.hasFocus = () => true;
    try {
      window.dispatchEvent(byUser(new window.FocusEvent("blur")));
    } finally {
      document.hasFocus = hasFocus;
    }
    assert.equal(inputCount(), before + 1);
  } finally {
    stop();
  }
  window.dispatchEvent(byUser(new window.WheelEvent("wheel")));
  assert.equal(inputCount(), before + 1, "a closed scope hears nothing");
  stopInputs = runScoped(userInputsLayer);
});

test("an edit Leaf's own box reports is the user's, and a page script's input isn't", () => {
  const input = () => new window.Event("input", { bubbles: true, composed: true });
  const before = inputCount();
  for (const [tag, counted] of [
    ["textarea", 0],
    ["leaf-text", 1],
  ]) {
    const box = document.body.appendChild(document.createElement(tag));
    box.dispatchEvent(input());
    box.remove();
    assert.equal(inputCount() - before, counted, tag);
  }
});

test("a press on a label keeps the user on the control they stood on until it lands", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  box.append(label);
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  pointer("pointerdown", label);
  // The press blurs the field to the body before the platform focuses the control.
  first.blur();
  await settled();
  assert.equal(focused(readAtom), first);
  assert.notEqual(holdFocus(box), null);
  assert.deepEqual(heard, []);
  pointer("pointerup", label);
  click(label);
  check.focus();
  assert.equal(focused(readAtom), check);
  await readersHeard();
  assert.deepEqual(heard, [[check, "press"]]);
});

// A busy page can take keys pressed soon after a click ahead of the task that ends its press.
test("a Tab straight after a press in a labeled field is a step from it", async () => {
  const { box, second } = scene();
  const label = document.createElement("label");
  const field = document.createElement("input");
  label.append("Heading", field);
  box.prepend(label);
  pointer("pointerdown", field, "mouse");
  field.focus();
  pointer("pointerup", field, "mouse");
  click(field);
  await readersHeard();
  heard.length = 0;
  key(field, "Tab");
  second.focus();
  assert.equal(focused(readAtom), second);
  await settled();
  assert.deepEqual(heard, [[second, "step"]]);
});

// Safari on a Mac steps onto buttons with Option+Tab under its default settings.
test("an Option+Tab arrival is a step, and a Ctrl+Tab one a move", async () => {
  const { first, second } = scene();
  first.focus();
  await settled();
  heard.length = 0;
  key(first, "Tab", { altKey: true });
  second.focus();
  await settled();
  assert.deepEqual(heard, [[second, "step"]]);
  heard.length = 0;
  key(second, "Tab", { ctrlKey: true });
  first.focus();
  await settled();
  assert.deepEqual(heard, [[first, "move"]]);
});

test("a hold restored where the user still is leaves the caret they have moved since", async () => {
  const { box, first } = scene();
  focusDestination(first, "move");
  first.value = "Half a thought";
  first.setSelectionRange(4, 4);
  const restore = holdFocus(box);
  first.setSelectionRange(6, 6);
  assert.equal(restore?.(), true);
  assert.deepEqual([first.selectionStart, first.selectionEnd], [6, 6]);
});

test("a hold restored by the blur of the node a placement leaves gives way to it", async () => {
  const { box, first, other } = scene();
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  const restore = holdFocus(box);
  let restored = null;
  first.addEventListener("blur", () => void (restored = restore?.()), { once: true });
  focusDestination(other, "return");
  assert.equal(restored, false);
  assert.equal(document.activeElement, other);
  await readersHeard();
  assert.deepEqual(heard, [[other, "return"]]);
});

test("a hold during a press on a label's control leaves the platform to focus the control", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const radio = document.createElement("input");
  radio.type = "radio";
  label.append(radio, "Billing");
  box.append(label);
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  pointer("pointerdown", radio);
  // The press blurs the field to the body on its way to the radio, and a redraw that
  // the field's change starts holds the user's place meanwhile.
  first.blur();
  const restore = holdFocus(box);
  assert.equal(restore?.(), true);
  assert.equal(document.activeElement, document.body);
  assert.equal(focused(readAtom), first);
  radio.focus();
  await settled();
  assert.deepEqual(heard, [[radio, "press"]]);
});

test("a label press through a focusable container tells no reader of the container", async () => {
  scene();
  const thread = document.createElement("section");
  thread.tabIndex = -1;
  const field = document.createElement("input");
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  thread.append(field, label);
  document.body.append(thread);
  focusDestination(field, "move");
  const held = holdFocus(thread);
  await readersHeard();
  heard.length = 0;
  pointer("pointerdown", label);
  // The press's default focuses the containing thread before its click.
  thread.focus();
  await settled();
  assert.deepEqual(heard, []);
  assert.equal(focused(readAtom), field);
  pointer("pointerup", label);
  click(label);
  check.focus();
  await settled();
  assert.deepEqual(heard, [[check, "press"]]);
  assert.equal(held(), false);
});

test("a label press whose control takes no focus leaves the user nowhere, by their own move", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  box.append(label);
  focusDestination(first, "move");
  const held = holdFocus(box);
  await readersHeard();
  heard.length = 0;
  pointer("pointerdown", label);
  first.blur();
  pointer("pointerup", label);
  click(label);
  await settled();
  assert.deepEqual(heard, [[null, "move"]]);
  assert.equal(held(), false);
  assert.equal(document.activeElement, document.body);
});

// A tab panel that holds words and a button, on its own or in a box a press focuses.
function tabPanel(around = document.body) {
  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");
  panel.tabIndex = 0;
  const words = document.createElement("p");
  words.append("Words in the open tab");
  // Safari focuses no button a press lands on, and goes on to what holds it.
  const button = document.createElement("button");
  panel.append(words, button);
  around.append(panel);
  return { panel, words, button };
}

test("a press on what a tab panel holds takes the user where it would without the panel", async () => {
  for (const boxed of [false, true]) {
    const { first } = scene();
    const thread = document.createElement("section");
    thread.tabIndex = -1;
    document.body.append(thread);
    const { panel, words, button } = tabPanel(boxed ? thread : document.body);
    const lands = boxed ? [thread, "press"] : [null, "move"];
    for (const [from, on] of [
      [first, words],
      [panel, words],
      [first, button],
    ])
      for (const type of ["mouse", "touch"]) {
        const says = `${from.localName} ${on.localName} ${type} ${boxed}`;
        focusDestination(from, "move");
        await readersHeard();
        heard.length = 0;
        pointer("pointerdown", on, type);
        // A tap's mouse events all follow its release.
        if (type === "touch") pointer("pointerup", on, type);
        mousedown(on);
        panel.focus();
        // The panel keeps its stop and the browser's focus, so a script finds both.
        assert.equal(panel.getAttribute("tabindex"), "0");
        assert.equal(document.activeElement, panel);
        assert.equal(focused(readAtom), lands[0] ?? document.body, says);
        follows();
        if (type === "mouse") pointer("pointerup", on, type);
        click(on);
        await settled();
        await settled();
        assert.equal(focused(readAtom), lands[0] ?? document.body, says);
        follows();
        assert.deepEqual(heard, [lands], says);
      }
  }
});

test("a key, a placement or a press on the panel itself puts the user on a tab panel", async () => {
  const { first } = scene();
  const { panel, words } = tabPanel();
  const press = async (on) => {
    pointer("pointerdown", on);
    mousedown(on);
    panel.focus();
    pointer("pointerup", on, "mouse");
    click(on);
    await settled();
  };
  await press(words);
  assert.equal(focused(readAtom), document.body);
  heard.length = 0;
  focusDestination(panel, "return");
  await readersHeard();
  assert.equal(focused(readAtom), panel);
  assert.deepEqual(heard, [[panel, "return"]]);
  first.focus();
  await press(words);
  key(panel, "Tab");
  first.focus();
  key(first, "Tab");
  panel.focus();
  assert.equal(focused(readAtom), panel);
  first.focus();
  await press(panel);
  assert.equal(focused(readAtom), panel);
});

test("a placement on a tab panel during a press on it stands, and the panel keeps its stop", async () => {
  const { first } = scene();
  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");
  panel.tabIndex = 0;
  const words = document.createElement("p");
  words.append("Words in the open tab");
  panel.append(words);
  document.body.append(panel);
  first.focus();
  await settled();
  heard.length = 0;
  pointer("pointerdown", words);
  mousedown(words);
  panel.focus();
  await readersHeard();
  heard.length = 0;
  focusDestination(panel, "move");
  pointer("pointerup", words, "mouse");
  click(words);
  await settled();
  assert.deepEqual(heard, [[panel, "move"]]);
  assert.equal(document.activeElement, panel);
  focusDestination(first, "move");
  await readersHeard();
  assert.equal(panel.getAttribute("tabindex"), "0");
});

test("a native menu lands a label press, whose release it swallowed", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  label.append(
    "Agree",
    Object.assign(document.createElement("input"), { type: "checkbox" }),
  );
  box.append(label);
  focusDestination(first, "move");
  pointer("pointerdown", label);
  first.blur();
  label.dispatchEvent(
    new window.MouseEvent("contextmenu", { bubbles: true, composed: true }),
  );
  await settled();
  assert.equal(focused(readAtom), document.body);
});

test("delayed work follows a hold that carries the user to the node replacing theirs", () => {
  const { box, first } = scene();
  focusDestination(first, "move");
  const mayFocus = retainUserIntent();
  const restore = holdFocus(box);
  const fresh = document.createElement("input");
  first.replaceWith(fresh);
  assert.equal(restore(fresh), true);
  assert.equal(mayFocus(), true);
  // A second render carries the user on again before they do anything.
  const again = holdFocus(box);
  const newer = document.createElement("input");
  fresh.replaceWith(newer);
  assert.equal(again(newer), true);
  assert.equal(mayFocus(), true);
  key(newer);
  assert.equal(mayFocus(), false);
});

test("a hold leaves a still-painted inert layer for its replacement", () => {
  const { box, first, other } = scene();
  focusDestination(first, "move");
  const restore = holdFocus(box);
  // A closing layer can keep painting through its fade while the browser has
  // not yet blurred its control. Its old focus must not satisfy the hold.
  box.inert = true;
  assert.equal(restore(other), true);
  assert.equal(focused(readAtom), other);
});

test("a widget's hold leaves the user on the frame they stand in, over the field they left", () => {
  const { box, first } = scene();
  const frame = document.createElement("iframe");
  box.append(frame);
  focusDestination(first, "move");
  frame.focus();
  // The field the user left is the place last heard of, as where they went on into a
  // frame in a browser.
  first.dispatchEvent(
    new window.FocusEvent("focusout", { bubbles: true, composed: true }),
  );
  const restore = holdFocus(box, { key: "data-row", alike: false });
  assert.equal(restore(box), true);
  assert.equal(focused(readAtom), frame);
});

test("a frame shows its focus while a key, not a press, is the user's latest input in it", async () => {
  const { box } = scene();
  const frame = document.createElement("iframe");
  // A browser never matches `:focus-visible` on a frame's host; happy-dom does.
  frame.matches = (selector) =>
    !selector.includes(":focus-visible") &&
    Element.prototype.matches.call(frame, selector);
  box.append(frame);
  key(document.body);
  frame.focus();
  await settled();
  assert.equal(shownFocus(readAtom), frame);
  inputInFrame(frame, "pointerdown");
  assert.equal(shownFocus(readAtom), null);
  inputInFrame(frame, "keydown");
  assert.equal(shownFocus(readAtom), frame);
  // A press that arrives on the frame itself leaves it unseen until a key inside it.
  frame.blur();
  await settled();
  pointer("pointerdown", frame, "mouse");
  frame.focus();
  await settled();
  assert.equal(shownFocus(readAtom), null);
  inputInFrame(frame, "keydown");
  assert.equal(shownFocus(readAtom), frame);
});

test("unseen press focus stays hidden through Chromium's synchronous keydown flip until a key leaves it ringed", async () => {
  const { other } = scene();
  let focusVisible = false;
  other.matches = (selector) =>
    selector.includes(":focus-visible")
      ? focusVisible
      : Element.prototype.matches.call(other, selector);
  // Pointer press focuses the button without `:focus-visible`.
  pointer("pointerdown", other, "mouse");
  other.focus();
  pointer("pointerup", other, "mouse");
  click(other);
  await settled();
  assert.equal(focused(readAtom), other);
  assert.equal(shownFocus(readAtom), null);

  // A bare modifier leaves `:focus-visible` false, so `unseenFocus` must stay held.
  key(other, "Meta");
  await settled();
  assert.equal(shownFocus(readAtom), null);

  // Fresh pointer press without reading `shownFocus` beforehand so `shownFocusAtom`
  // must evaluate fresh during `keydown` (not return a value cached before the flip).
  other.blur();
  await settled();
  pointer("pointerdown", other, "mouse");
  other.focus();
  pointer("pointerup", other, "mouse");
  click(other);
  await settled();

  // Chromium flips `:focus-visible` synchronously before dispatching `keydown`:
  // during keydown itself `shownFocus` still reports what was ringed before the key,
  // and once the task finishes with the ring still on the button, `shownFocus` sees it.
  focusVisible = true;
  let duringKeydown = undefined;
  const readDuring = () => {
    duringKeydown = shownFocus(readAtom);
  };
  other.addEventListener("keydown", readDuring, { once: true });
  key(other, "ArrowRight");
  assert.equal(duringKeydown, null);
  // The next key can come before any timer, and before this one's release. It acts on the
  // ringed button.
  other.addEventListener("keydown", readDuring, { once: true });
  key(other, "c");
  assert.equal(duringKeydown, other);
});

test("a user going back into a frame a change hid stands in the frame again", async () => {
  const { box } = scene();
  const frame = document.createElement("iframe");
  box.append(frame);
  frame.focus();
  await settled();
  // A change hides the frame, and focus falls to the body: a drop.
  frame.style.display = "none";
  frame.blur();
  await settled();
  assert.equal(focused(readAtom), document.body);
  assert.deepEqual(heard.at(-1), [null, "drop"]);
  // Shown again, the frame takes a press inside it, which reaches this document as no
  // event; the frame's owner reports the press.
  frame.style.display = "";
  unheard(() => frame.focus());
  heard.length = 0;
  inputInFrame(frame, "pointerdown");
  assert.equal(focused(readAtom), frame);
  follows();
  await readersHeard();
  assert.deepEqual(heard, [[frame, "press"]]);
});

test("a press into a frame inside a shadow tree stands the user in the frame", async () => {
  const { first } = scene();
  const host = document.createElement("div");
  const frame = document.createElement("iframe");
  host.attachShadow({ mode: "open" }).append(frame);
  document.body.append(host);
  focusDestination(first, "move");
  await settled();
  heard.length = 0;
  // Entering a frame reaches this document as the window's blur; Firefox updates
  // `activeElement` to the frame after `blur` dispatches.
  window.dispatchEvent(new window.Event("blur"));
  unheard(() => frame.focus());
  await settled();
  assert.equal(focused(readAtom), frame);
  follows();
  assert.deepEqual(heard, [[frame, "press"]]);

  // A window blur to another application leaves `activeElement` off any frame and
  // publishes nothing.
  focusDestination(first, "move");
  await settled();
  heard.length = 0;
  window.dispatchEvent(new window.Event("blur"));
  await settled();
  assert.equal(focused(readAtom), first);
  assert.deepEqual(heard, []);
  host.remove();
});

test("a keyed hold lands on the row keyed the same, or the nearest that survived", () => {
  scene();
  const list = document.createElement("ul");
  const row = (key) => {
    const item = document.createElement("button");
    item.dataset.row = key;
    return item;
  };
  list.append(row("a"), row("b"), row("c"));
  document.body.append(list);
  focusDestination(list.children[1], "move");
  const same = holdFocus(list, { key: "data-row" });
  list.replaceChildren(row("a"), row("b"), row("c"));
  assert.equal(same(), true);
  assert.equal(focused(readAtom), list.children[1]);

  const gone = holdFocus(list, { key: "data-row" });
  list.replaceChildren(row("a"), row("c"));
  assert.equal(gone(), true);
  assert.equal(focused(readAtom).dataset.row, "c");
});

test("a keyed hold reads the rows once however many held keys have gone", () => {
  scene();
  const list = document.createElement("ul");
  const rows = (prefix) =>
    Array.from({ length: 50 }, (_, at) => {
      const item = document.createElement("button");
      item.dataset.row = `${prefix}${at}`;
      return item;
    });
  list.append(...rows("old"));
  document.body.append(list);
  focusDestination(list.children[25], "move");
  const held = holdFocus(list, { key: "data-row" });
  list.replaceChildren(...rows("new"));
  let reads = 0;
  const read = list.querySelectorAll.bind(list);
  list.querySelectorAll = (selector) => (reads++, read(selector));
  const outside = document.createElement("button");
  document.body.append(outside);
  held(outside);
  assert.equal(focused(readAtom), outside);
  assert.equal(reads, 1);
});

test("a keyed hold lands on the like control of the row that survived", () => {
  scene();
  const list = document.createElement("ul");
  document.body.append(list);
  const row = (key) => {
    const item = document.createElement("li");
    item.dataset.row = key;
    const remove = document.createElement("button");
    remove.className = "remove";
    item.append(document.createElement("button"), remove);
    return item;
  };
  list.append(row("a"), row("b"), row("c"));
  focusDestination(list.children[1].querySelector(".remove"), "move");
  const restore = holdFocus(list, { key: "data-row" });
  list.replaceChildren(row("a"), row("c"));
  assert.equal(restore(), true);
  const at = focused(readAtom);
  assert.equal(at.classList.contains("remove"), true);
  assert.equal(at.parentElement.dataset.row, "c");
});

test("a closed dialog hands the user back into a shadow tree as a return", async () => {
  scene();
  const host = document.createElement("div");
  const dialog = document.createElement("dialog");
  document.body.append(host, dialog);
  const opener = document.createElement("button");
  host.attachShadow({ mode: "open" }).append(opener);
  const inside = document.createElement("button");
  dialog.append(inside);
  focusDestination(opener, "move");
  dialog.showModal();
  focusDestination(inside, "move");
  await readersHeard();
  heard.length = 0;
  dialog.close();
  dialog.style.display = "none";
  opener.focus();
  await readersHeard();
  assert.deepEqual(heard, [[opener, "return"]]);
});

test("a hand-back waiting a frame for its place yields to a key pressed meanwhile", async () => {
  for (const pressed of [false, true]) {
    const { box, first, other } = scene();
    focusDestination(first, "move");
    box.style.display = "none";
    other.style.display = "none";
    returnFocus(other);
    if (pressed) key(document.body);
    other.style.display = "";
    await new Promise(requestAnimationFrame);
    await settled();
    assert.equal(document.activeElement, pressed ? document.body : other);
  }
});

test("a change removing the node the user is on drops them, though no focusout fires", async () => {
  const { box, first } = scene();
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  // Firefox and WebKit fire no focusout here, as happy-dom doesn't; Chromium does.
  box.remove();
  // The change's record moves readings through get, and the readers hear the drop a
  // task later, as after any focusout.
  await Promise.resolve();
  assert.equal(focused(readAtom), document.body);
  follows();
  assert.deepEqual(heard, []);
  await settled();
  assert.equal(focused(readAtom), document.body);
  follows();
  assert.deepEqual(heard, [[null, "drop"]]);
});

test("a change removing the node a label press holds moves readings through get at its record", async () => {
  scene();
  const thread = document.createElement("section");
  thread.tabIndex = -1;
  const field = document.createElement("input");
  const label = document.createElement("label");
  label.append(
    "Agree",
    Object.assign(document.createElement("input"), { type: "checkbox" }),
  );
  thread.append(field, label);
  document.body.append(thread);
  focusDestination(field, "move");
  pointer("pointerdown", label);
  // The press's default focuses the containing thread before its click.
  thread.focus();
  field.remove();
  await Promise.resolve();
  assert.equal(focused(readAtom), thread);
  follows();
  pointer("pointerup", label);
  click(label);
  await settled();
});

test("a move to nowhere moves readings through get once the script that blurred ends", async () => {
  const { first } = scene();
  focusDestination(first, "move");
  // A reader in the script that blurs, as a draw replacing the node the user is on is,
  // still finds them on it, and the readings move at the microtask after.
  let during = null;
  first.addEventListener("blur", () => (during = focused(readAtom)), { once: true });
  first.blur();
  assert.equal(during, first);
  assert.equal(focused(readAtom), first);
  await Promise.resolve();
  assert.equal(focused(readAtom), document.body);
  follows();
});

test("a move from one node to another tells readings through get of no body on the way", () => {
  const { first, second } = scene();
  focusDestination(first, "move");
  const told = [];
  const stop = documentRuntime.registry.subscribe(following, (at) => told.push(at));
  try {
    focusDestination(second, "move");
    first.focus();
  } finally {
    stop();
  }
  assert.deepEqual(told, [second, first]);
});

test("readings through get run again only where the user moves, whatever a read found between", () => {
  const { first } = scene();
  focusDestination(first, "move");
  let runs = 0;
  const reading = Atom.make((get) => {
    runs += 1;
    return focused(get) === first;
  });
  const stop = documentRuntime.registry.subscribe(reading, () => {});
  runs = 0;
  try {
    // The field moved to another parent, which takes focus off it with no focusout in
    // Firefox and WebKit, a read on the way, and the user handed back to it.
    document.body.append(first);
    focused(readAtom);
    focusDestination(first, "return");
    // A press that leaves the user where they are.
    pointer("pointerdown", first);
    pointer("pointerup", first);
    assert.equal(runs, 0);
  } finally {
    stop();
  }
});

test("a reading through get made while the user's node is out of the document follows them back onto it", async () => {
  const { box, first } = scene();
  focusDestination(first, "move");
  const moved = createStateAtom(0);
  const reading = Atom.make((get) => {
    get(moved.atom);
    return focused(get);
  });
  const stop = documentRuntime.registry.subscribe(reading, () => {});
  try {
    // A re-render takes the field out and puts it back, and something else the reading
    // follows moves while the field is out.
    first.remove();
    moved.set(1);
    box.append(first);
    focusDestination(first, "return");
    await settled();
    assert.equal(documentRuntime.registry.get(reading), first);
    assert.equal(focused(readAtom), first);
    follows();
  } finally {
    stop();
    moved.dispose();
  }
});

test("a label press landing while the node it held is hidden leaves readings on the body", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  box.append(label);
  focusDestination(first, "move");
  pointer("pointerdown", label);
  first.hidden = true;
  first.blur();
  await settled();
  assert.equal(focused(readAtom), first);
  follows();
  pointer("pointerup", label);
  click(label);
  await settled();
  assert.equal(focused(readAtom), document.body);
  follows();
});

test("a key ending a label press whose node left moves readings through get", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  box.append(label);
  focusDestination(first, "move");
  pointer("pointerdown", label);
  first.blur();
  first.remove();
  key(document.body, "a");
  assert.equal(focused(readAtom), document.body);
  follows();
  pointer("pointerup", label);
  click(label);
  await settled();
});

test("a press on a label in the tab panel the user is on keeps readings through get on the panel", async () => {
  scene();
  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");
  panel.tabIndex = 0;
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  panel.append(label);
  document.body.append(panel);
  focusDestination(panel, "move");
  const told = [];
  const stop = documentRuntime.registry.subscribe(following, (at) => told.push(at));
  const pressedFrom = [];
  const stopPress = onPress(() => void pressedFrom.push(focused(readAtom)));
  // The label press leaves the user on the panel, for the press's own readers too.
  pointer("pointerdown", label);
  stop();
  stopPress();
  try {
    assert.equal(focused(readAtom), panel);
    follows();
    assert.deepEqual(told, []);
    assert.deepEqual(pressedFrom, [panel]);
  } finally {
    pointer("pointerup", label);
    click(label);
    await settled();
  }
});

test("a key ending a label press tells readings through get of no body on the way back", async () => {
  const { box, first } = scene();
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  label.append("Agree", check);
  box.append(label);
  focusDestination(first, "move");
  pointer("pointerdown", label);
  first.blur();
  const told = [];
  const stop = documentRuntime.registry.subscribe(following, (at) => told.push(at));
  key(document.body, "a");
  stop();
  assert.equal(focused(readAtom), first);
  follows();
  assert.deepEqual(told, []);
  pointer("pointerup", label);
  click(label);
  await settled();
});

test("a reading through get that throws is reported, and the readers still hear", async () => {
  const { first, second } = scene();
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  const reported = [];
  const report = (event) => reported.push(event.error);
  window.addEventListener("error", report);
  const failing = Atom.make((get) => focused(get) === second);
  const stop = documentRuntime.registry.subscribe(failing, (onSecond) => {
    if (onSecond) throw new Error("a reading that fails");
  });
  try {
    focusDestination(second, "move");
  } finally {
    stop();
    window.removeEventListener("error", report);
  }
  await readersHeard();
  assert.deepEqual(heard, [[second, "move"]]);
  assert.deepEqual(
    reported.map((error) => error.message),
    ["a reading that fails"],
  );
  follows();
});

test("a return to the node a drop left tells the readers", async () => {
  const { box, first } = scene();
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  box.remove();
  // The readers hear the drop a task after the change's record.
  await Promise.resolve();
  await settled();
  assert.deepEqual(heard, [[null, "drop"]]);
  document.body.append(box);
  focusDestination(first, "return");
  await readersHeard();
  assert.deepEqual(heard, [
    [null, "drop"],
    [first, "return"],
  ]);
  follows();
});

test("a reading through get that moves the user names its own cause", async () => {
  const { first, second, other } = scene();
  const moving = Atom.make((get) => focused(get) === second);
  const stop = documentRuntime.registry.subscribe(moving, (onSecond) => {
    if (onSecond) focusDestination(other, "move");
  });
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  focusDestination(second, "return");
  stop();
  await readersHeard();
  assert.deepEqual(heard, [[other, "move"]]);
  follows();
});

test("a failed focus arrival drops the user", async () => {
  const { first, other } = scene();
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  other.addEventListener("focus", () => other.remove(), { once: true });
  other.focus();
  await settled();
  assert.equal(focused(readAtom), document.body);
  assert.deepEqual(heard, [[null, "drop"]]);
});

test("a failed focus arrival inside a shadow tree moves readings through get", async () => {
  scene();
  const host = document.createElement("div");
  const from = document.createElement("button");
  const to = document.createElement("button");
  host.attachShadow({ mode: "open" }).append(from, to);
  document.body.append(host);
  focusDestination(from, "move");
  await readersHeard();
  heard.length = 0;
  to.addEventListener("focus", () => to.remove(), { once: true });
  to.focus();
  await settled();
  assert.equal(focused(readAtom), document.body);
  follows();
  assert.deepEqual(heard, [[null, "drop"]]);
});

test("holds nest, and wait out a closing layer's hand-back across scripts", async () => {
  const { box, first } = scene();
  const strip = document.createElement("dialog");
  const inside = document.createElement("input");
  strip.append(inside);
  box.append(strip);
  strip.show();
  focusDestination(inside, "move");
  const outer = holdFocus(box);
  const restore = holdFocus(box);
  // A render takes the strip away, which hands the user back to its opener as it closes.
  strip.close();
  first.focus();
  const again = document.createElement("dialog");
  const next = document.createElement("input");
  const fresh = document.createElement("input");
  again.append(next, fresh);
  strip.replaceWith(again);
  again.show();
  await settled();
  assert.equal(focused(readAtom), first);
  assert.equal(restore(next), true);
  next.remove();
  await settled();
  assert.equal(outer(fresh), true);
  assert.equal(focused(readAtom), fresh);
});

test("a hold's restore whose arrival fails drops the user, and is no newer word to a hold", async () => {
  const { box, first } = scene();
  const strip = document.createElement("dialog");
  const inside = document.createElement("button");
  strip.append(inside);
  box.append(strip);
  strip.show();
  focusDestination(inside, "move");
  const outer = holdFocus(box);
  const restore = holdFocus(box);
  // A render takes the strip away, which hands the user back to its opener as it
  // closes; the replacement's control goes as focus reaches it.
  strip.close();
  first.focus();
  const again = document.createElement("dialog");
  const failing = document.createElement("button");
  const fresh = document.createElement("button");
  again.append(failing, fresh);
  strip.replaceWith(again);
  again.show();
  failing.addEventListener("focus", () => failing.remove(), { once: true });
  await readersHeard();
  heard.length = 0;
  assert.equal(restore(failing), false);
  await settled();
  assert.equal(focused(readAtom), document.body);
  follows();
  assert.deepEqual(heard, [[null, "drop"]]);
  assert.equal(outer(fresh), true);
  assert.equal(focused(readAtom), fresh);
});

test("what an owner keeps of a press lasts until the press is over, and no longer", async () => {
  const { box, other } = scene();
  const kept = pressRecords();
  const overs = [];
  const stop = onPress(() => () => () => overs.push("over"));
  const down = (target, pointerType = "touch") => {
    pointer("pointerdown", target, pointerType);
    kept.keep({ pointerId: 1 }, target.localName);
  };
  // A widget can stop its release; the canonical owner still hears it first.
  box.addEventListener("pointerup", (event) => event.stopImmediatePropagation());
  // A tap can still be owed its click in a later task, so what was kept still reads.
  down(box);
  pointer("pointerup", box, "touch");
  await settled();
  assert.equal(pressing()?.released, true);
  assert.equal(kept.kept(), "section");
  // The next press is over the one before before it begins, owed click or not.
  down(other);
  assert.deepEqual(overs, ["over"]);
  assert.equal(kept.kept(), "button");
  // A cancel owes no click: the press is over at the task after it.
  pointer("pointercancel", other, "touch");
  assert.equal(kept.kept(), "button");
  await settled();
  assert.equal(pressing(), null);
  assert.equal(kept.kept(), null);
  // A newer input follows every event a release owes: a key ends the stage it leaves.
  down(box);
  pointer("pointerup", box, "touch");
  key(box);
  await settled();
  assert.equal(pressing(), null);
  assert.deepEqual(overs, ["over", "over", "over"]);
  // A native menu swallows release, so it also ends the owner's work.
  down(box);
  box.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true }));
  await settled();
  assert.equal(pressing(), null);
  assert.deepEqual(overs, ["over", "over", "over", "over"]);
  // A mouse click belongs to the release task. A missing click leaves no hold.
  down(box, "mouse");
  pointer("pointerup", box, "mouse");
  assert.equal(kept.kept(), "section");
  await settled();
  assert.equal(kept.kept(), null);
  stop();
});

test("documentHoldsKeys and advertisesKeys follow window focus and child frames", async () => {
  const { first } = scene();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const originalHasFocus = document.hasFocus;
  let windowFocused = true;
  document.hasFocus = () => windowFocused;
  const changes = [];
  const stop = documentRuntime.registry.subscribe(documentHoldsKeysAtom, (held) =>
    changes.push(held),
  );
  try {
    focusDestination(first, "move");
    assert.equal(documentHoldsKeys(), true);
    assert.equal(advertisesKeys(readAtom), true);
    changes.length = 0;

    // Blurring the window withdraws keyboard focus and live key adverts.
    windowFocused = false;
    window.dispatchEvent(new window.Event("blur"));
    assert.equal(documentHoldsKeys(), false);
    assert.equal(advertisesKeys(readAtom), false);
    assert.deepEqual(changes, [false]);

    // Returning focus restores both.
    windowFocused = true;
    window.dispatchEvent(new window.Event("focus"));
    assert.equal(documentHoldsKeys(), true);
    assert.equal(advertisesKeys(readAtom), true);
    assert.deepEqual(changes, [false, true]);

    // Delayed `hasFocus()` drop after window blur still settles on the next task.
    window.dispatchEvent(new window.Event("blur"));
    windowFocused = false;
    await settled();
    assert.equal(documentHoldsKeys(), false);
    assert.deepEqual(changes, [false, true, false]);

    windowFocused = true;
    window.dispatchEvent(new window.Event("focus"));
    assert.equal(documentHoldsKeys(), true);
    changes.length = 0;

    // Entering a child frame withdraws this document's keyboard focus even while
    // `document.hasFocus()` stays true for the ancestor document.
    frame.focus();
    assert.equal(documentHoldsKeys(), false);
    assert.equal(advertisesKeys(readAtom), false);
    assert.deepEqual(changes, [false]);

    focusDestination(first, "move");
    assert.equal(documentHoldsKeys(), true);
    assert.equal(advertisesKeys(readAtom), true);
    assert.deepEqual(changes, [false, true]);
  } finally {
    stop();
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
    frame.remove();
  }
});

test("a reader of keyboard focus that moves the user has the readers' last word", async () => {
  const { first, other } = scene();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const originalHasFocus = document.hasFocus;
  document.hasFocus = () => true;
  focusDestination(first, "move");
  // Entering the frame takes keyboard input from the document, and its reader moves
  // the user on.
  const stop = documentRuntime.registry.subscribe(documentHoldsKeysAtom, (holds) => {
    if (!holds) focusDestination(other, "move");
  });
  await readersHeard();
  heard.length = 0;
  try {
    frame.focus();
    assert.equal(focused(readAtom), other);
    await readersHeard();
    assert.deepEqual(heard, [[other, "move"]]);
  } finally {
    stop();
    document.hasFocus = originalHasFocus;
    frame.remove();
  }
});

// jsdom lays nothing out, so no point of the window shows a block to read.
document.elementsFromPoint = () => [];
/** A figure on screen at the head of `box`, which holds no words, so a let-go beside it
 *  lands on it. */
function figureIn(box) {
  const figure = document.createElement("figure");
  const at = new DOMRect(0, 100, 100, 20);
  figure.getBoundingClientRect = () => at;
  figure.getClientRects = () => [at];
  box.prepend(figure);
  return figure;
}

test("landAtReading tells the readers the user is at nothing, as a move, and voids pending holds", async () => {
  const { box, first } = scene();
  const block = figureIn(box);
  focusDestination(first, "move");
  await readersHeard();
  const restore = holdFocus(box);
  const seen = [];
  const stop = onLocationChange((node, cause, left) => {
    seen.push({ node, cause, left });
  });
  try {
    landAtReading(block);
    // The landing voids a pending hold at once.
    const fresh = document.createElement("input");
    first.replaceWith(fresh);
    assert.equal(restore(fresh), false);
    // The focus that moves where Tab starts is part of the landing's script, so the
    // readers hear only where it leaves the user.
    await readersHeard();
  } finally {
    stop();
  }

  assert.equal(seen.length, 1);
  assert.equal(seen[0].node, null);
  assert.equal(seen[0].cause, "move");
  assert.equal(seen[0].left, first);
});

test("a landing at the reading that throws still moves readings to where it left the user", async () => {
  const { onLanding } = await import("/runtime/dom/focus-layers.js");
  const { box, first } = scene();
  const block = figureIn(box);
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  // The landing moves the user off the field to nothing, and then fails.
  first.blur = function () {
    window.HTMLElement.prototype.blur.call(this);
    throw new Error("a landing that fails");
  };
  try {
    assert.throws(() => landAtReading(block), /a landing that fails/);
  } finally {
    delete first.blur;
  }
  assert.equal(document.activeElement, document.body);
  assert.equal(focused(readAtom), document.body);
  follows();
  await readersHeard();
  assert.deepEqual(heard, [[null, "move"]]);

  // A reader of the landing that throws is reported, and the readings still move.
  focusDestination(first, "move");
  await readersHeard();
  heard.length = 0;
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error.message);
  const stop = onLanding(() => {
    throw new Error("a landing reader that fails");
  });
  try {
    landAtReading(block);
  } finally {
    stop();
    globalThis.reportError = report;
  }
  assert.deepEqual(reported, ["a landing reader that fails"]);
  assert.equal(focused(readAtom), document.body);
  follows();
  await readersHeard();
  assert.deepEqual(heard, [[null, "move"]]);
});

test("each landing reader hears the landing though another throws, and a landing that fails before it lands tells them nothing and leaves the readings with the user", async () => {
  const { onLanding } = await import("/runtime/dom/focus-layers.js");
  const { box, first } = scene();
  const block = figureIn(box);
  focusDestination(first, "move");
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error.message);
  const landed = [];
  const stops = [
    onLanding(() => {
      throw new Error("a landing reader that fails");
    }),
    onLanding((at) => landed.push(at)),
  ];
  try {
    landAtReading(block);
    assert.deepEqual(reported, ["a landing reader that fails"]);
    assert.deepEqual(landed, [block]);

    // The block refuses focus by throwing, so the user is still on the field.
    focusDestination(first, "move");
    heard.length = 0;
    block.focus = () => {
      throw new Error("a landing that fails");
    };
    assert.throws(() => landAtReading(block), /a landing that fails/);
    assert.equal(document.activeElement, first);
    assert.equal(focused(readAtom), first);
    follows();
    assert.deepEqual(heard, []);
    assert.deepEqual(landed, [block]);
  } finally {
    for (const stop of stops) stop();
    delete block.focus;
    globalThis.reportError = report;
  }
});

test("a held thread stays on its press until that press is over, and a newer press ends the prior one cleanly", async () => {
  const { currentLocationThreadId } = await import("/runtime/records/thread/focus.js");
  scene();
  const threadA = document.createElement("section");
  threadA.className = "lf-page-thread";
  threadA.dataset.lfThread = "t-a";
  threadA.tabIndex = -1;
  const threadB = document.createElement("section");
  threadB.className = "lf-page-thread";
  threadB.dataset.lfThread = "t-b";
  threadB.tabIndex = -1;
  const page = document.createElement("p");
  document.body.append(threadA, threadB, page);

  // The reading the margin's selection follows, kept mounted as a row keeps it: it
  // answers what a one-shot read answers at every step, and each move it makes is heard.
  const drawn = Atom.make((get) => currentLocationThreadId(get));
  const heardThreads = [];
  const stop = documentRuntime.registry.subscribe(drawn, (id) => heardThreads.push(id));
  const reads = (id) => {
    assert.equal(currentLocationThreadId(), id);
    assert.equal(documentRuntime.registry.get(drawn), id);
  };
  try {
    // Press #1 starts in threadA and blurs it; the thread stays held through pointerup
    // while the press still owes its click.
    focusDestination(threadA, "move");
    reads("t-a");
    pointer("pointerdown", page);
    threadA.blur();
    await settled();
    pointer("pointerup", page);
    reads("t-a");

    // Press #2 begins in threadB before press #1 is over: press #1 finishes first and
    // cannot clear press #2's held thread.
    focusDestination(threadB, "move");
    pointer("pointerdown", page);
    threadB.blur();
    await settled();
    reads("t-b");

    // Ending press #2 clears its held thread, and the reading hears it as it ends.
    heardThreads.length = 0;
    pointer("pointercancel", page);
    await settled();
    reads(null);
    assert.deepEqual(heardThreads, [null]);

    // A second press started outside any thread ends press #1 at once, before it.
    focusDestination(threadA, "move");
    await settled();
    pointer("pointerdown", page);
    threadA.blur();
    await settled();
    reads("t-a");
    pointer("pointerup", page);
    heardThreads.length = 0;
    pointer("pointerdown", page);
    reads(null);
    assert.deepEqual(heardThreads, [null]);
    pointer("pointercancel", page);
    await settled();
  } finally {
    stop();
    threadA.remove();
    threadB.remove();
    page.remove();
  }
});
