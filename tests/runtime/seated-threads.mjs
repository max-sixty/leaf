// A page widget whose view draws an outlet for the threads about it (`ThreadCards`), as
// a package widget does, mounted on the page; a thread's card drawn alone, as a surface
// draws it (`mountCard`); and the threads the server's reading holds about it.
import assert from "node:assert/strict";
import { Atom, Html, Layer, Schema } from "/vendor/effect-ui.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
import { ThreadCard } from "/runtime/records/thread/card.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { threadStateAtom } from "/runtime/records/thread/state.js";
import { placeThreads } from "/runtime/records/thread/anchor-placement.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { mountTree } from "./mount-tree.mjs";
import { servedState, servedThread } from "../served.mjs";

let count = 0;
const modules = {};

/** A thread view's reply box wiring as a test that draws threads needs it, which
 *  composing-input.test.mjs covers: the box names its editing session, as the
 *  wiring does, and answers what the views read of it. */
export const wireInput = (input, { session } = {}) => {
  if (input && session) input.setAttribute("data-lf-session", session);
  return Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    closed: () => false,
    cancelDictation() {},
    writingAtom: Atom.make(false),
  });
};

// Provide `commands` as the acts threads' cards take (`ThreadActions`), until the
// returned function takes them back.
const provideCommands = (commands) =>
  provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...getService(ThreadActions),
      commands,
    }),
  );

/** Mount the page widget `id`, whose view draws an outlet for the threads about it,
 *  with `commands` as the acts its threads' cards take (`ThreadActions`). Gives,
 *  once the widget has drawn, its element and what takes it down. */
export async function mountSeat(id, commands) {
  const tag = `lf-seat-test-${++count}`;
  modules[tag] = `widgets/${tag}.js`;
  adoptRegistry({
    $layer: { generation: `seat-${tag}` },
    $modules: { ...modules },
    [tag]: {},
  });
  defineTestWidget(
    tag,
    Html.component({
      name: "SeatHost",
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        drawRoot(h, (root) =>
          root.children(ThreadCards(h, { key: "seat", props: {} })),
        ),
    }),
  );
  const restore = provideCommands(commands);
  const holder = document.createElement("div");
  document.body.append(holder);
  const template = document.createElement("template");
  template.innerHTML = `<${tag} id="${id}"></${tag}>`;
  const tree = mountTree(holder, walkSource(template.content));
  // The widget draws its element anew once its code arrives, which the page's
  // presentation waits for.
  await whenApplicationPresented();
  const owner = /** @type {HTMLElement} */ (holder.querySelector(tag));
  assert.ok(owner.hasAttribute("data-lf-rendered"), "the seat's widget draws");
  return {
    owner,
    end() {
      tree.close();
      holder.remove();
      restore();
    },
  };
}

// A box holding one thread's card, as the surface `surface` draws it.
const CardHost = Html.component({
  name: "CardHost",
  props: Schema.Struct({ thread: Schema.String, surface: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      ThreadCard(h, {
        key: h.props.thread,
        props: { thread: h.props.thread, surface: h.props.surface, folded: false },
      }),
    ),
});

/** Draw the card of the thread `key` names in a box of its own on the page, as the
 *  surface `surface` draws it, with `commands` as the acts it takes (`ThreadActions`).
 *  Gives the box and what takes the card down. */
export function mountCard(key, commands, { surface = "margin" } = {}) {
  const restore = provideCommands(commands);
  const host = document.createElement("div");
  document.body.append(host);
  const view = mountChrome(CardHost, host, Atom.make({ thread: key, surface }));
  return {
    host,
    end() {
      view.close();
      host.remove();
      restore();
    },
  };
}

/** Publish `threads`, each the messages of one thread about the element `section`
 *  names, whether the user resolved it, and any other field the server sends of it
 *  (`servedThread`), as the server's reading holds them, and place them on the page as
 *  it stands. */
export function serveThreads(section, threads) {
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: threads.map(({ messages, resolved = false, ...fields }) =>
                servedThread(messages, {
                  anchor: { section },
                  seat: section,
                  ...(resolved
                    ? { resolved: { id: "closed", kind: "resolve", author: "user" } }
                    : {}),
                  ...fields,
                }),
              ),
            },
          },
        },
      },
    }),
  );
  setAnchoringReady(true);
  const held = readAtom(threadStateAtom).collection.threads;
  placeThreads({
    threads: held,
    draft: { open: false, anchor: null },
    saved: [],
  });
  return held;
}

/** Wait while the tasks queued now, and those they queue, run. */
export const turns = async (count = 10) => {
  for (let turn = 0; turn < count; turn++)
    await new Promise((resolve) => globalThis.setImmediate(resolve));
};
