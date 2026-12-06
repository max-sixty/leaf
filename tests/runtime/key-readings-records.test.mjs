/* A key's availability and its row's words and button follow the state they read
   through `get`, with no paint of the keys: Escape's page step and the rung standing,
   the image viewer and its dialog opening, a thread's keys and the thread the user is at,
   Copy and whether words are selected, and Undo and a reading's presentation. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { live, titleOf, word } from "/runtime/dom/keyboard/bindings.js";
import { BACK_OUT, pageRung, pageScopes } from "/runtime/dom/keyboard/register.js";
import { commandsWithin } from "/runtime/dom/keyboard/scopes.js";
import { mediaViewer } from "/runtime/records/media.js";
import { declareThreadKeys } from "/runtime/records/thread/landing.js";
import { createUndo } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedUndo } from "../served.mjs";

// A reading followed as a mounted atom follows it, as an element's reflection does.
function follow(read) {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
}
// The page's own row declared as `id`.
const pageRow = (id) =>
  pageScopes()
    .flatMap((scope) => (typeof scope === "symbol" ? [] : scope.rows))
    .find((row) => row.id === id);
const selectionMoved = () => document.dispatchEvent(new Event("selectionchange"));

test("Escape's page step says the step that stands as the state it reads moves", () => {
  const standing = createStateAtom(false);
  const withdraw = pageRung("page", (get) =>
    get(standing.atom) ? { title: "close the probe", out: () => {} } : null,
  );
  const title = follow((get) => titleOf(get, BACK_OUT));
  try {
    assert.equal(title.now(), "Back");
    standing.set(true);
    assert.equal(title.now(), "close the probe");
  } finally {
    title.stop();
    withdraw();
    standing.dispose();
  }
});

test("the image viewer's keys stand as an image opens in it and go as it closes", () => {
  // Startup seats the viewer; a press on an image link to its own file opens it.
  document.body.append(mediaViewer);
  const link = document.createElement("a");
  link.href = "/media/051bee487bfb5d13.png";
  const image = document.createElement("img");
  image.src = link.href;
  link.append(image);
  document.body.append(link);
  const offered = follow((get) => commandsWithin(get, mediaViewer).length > 0);
  try {
    assert.equal(offered.now(), false);
    link.click();
    assert.equal(mediaViewer.open, true);
    assert.equal(offered.now(), true);
    mediaViewer.close();
    assert.equal(offered.now(), false);
  } finally {
    offered.stop();
    if (mediaViewer.open) mediaViewer.close();
    mediaViewer.remove();
    link.remove();
  }
});

test("a thread's keys press the controls of the thread the user is at, and Copy waits on selected words", () => {
  // Two drawn threads, each with its move press and a message whose Copy link stands in
  // its head.
  const thread = (id) => {
    const node = document.createElement("section");
    node.className = "lf-page-thread";
    node.setAttribute("data-lf-thread", id);
    const move = document.createElement("button");
    move.className = "lf-thread-move";
    const message = document.createElement("div");
    message.className = "lf-msg";
    message.innerHTML =
      '<div class="lf-msg-head"><button class="lf-msg-copy"></button><button class="lf-msg-link"></button></div><p>Words of the message</p>';
    node.append(move, message);
    document.body.append(node);
    return { node, move, message };
  };
  const [first, second] = [thread("t1"), thread("t2")];
  const here = createStateAtom(first.node);
  declareThreadKeys((get) => get(here.atom));
  const move = follow((get) => word(get, pageRow("thread.move").control));
  const copy = follow((get) => word(get, pageRow("message.copy").control));
  const copies = follow((get) => live(get, pageRow("message.copy")));
  try {
    assert.equal(move.now(), first.move);
    assert.equal(copy.now(), first.message.querySelector(".lf-msg-copy"));
    here.set(second.node);
    assert.equal(move.now(), second.move);
    assert.equal(copy.now(), second.message.querySelector(".lf-msg-copy"));
    // Copy presses the message's own while nothing is selected, and leaves the browser
    // its copy of selected words.
    const words = second.message.querySelector("p").firstChild;
    getSelection().collapse(words, 0);
    selectionMoved();
    assert.equal(copies.now(), true);
    getSelection().setBaseAndExtent(words, 0, words, 5);
    selectionMoved();
    assert.equal(copies.now(), false);
  } finally {
    for (const reading of [move, copy, copies]) reading.stop();
    getSelection().removeAllRanges();
    first.node.remove();
    second.node.remove();
    here.dispose();
  }
});

test("Undo's key waits while a reading is presented and stands once it is", () => {
  const event = {
    kind: "action",
    id: "e1",
    seq: 1,
    widget: "choice",
    action: "decide",
    detail: {},
    revision: 1,
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      events: [event],
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: { basis: { through_seq: 1 }, undo: servedUndo([{ event, newest: true }]) },
        },
      },
    }),
  );
  const presenting = createStateAtom(true);
  createUndo({
    post: () => Promise.resolve(null),
    stateApplying: (get) => get(presenting.atom),
    unaccountedGesture: () => false,
  });
  const undoes = follow((get) => live(get, pageRow("history.undo")));
  try {
    assert.equal(undoes.now(), false);
    presenting.set(false);
    assert.equal(undoes.now(), true);
  } finally {
    undoes.stop();
    presenting.dispose();
    applicationState.adopt(servedState());
  }
});
