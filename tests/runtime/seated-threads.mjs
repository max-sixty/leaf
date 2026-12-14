// A page widget whose view draws an outlet for the threads about it (`ThreadCards`), as
// a package widget does, mounted on the page, and the threads the server's reading
// holds about it.
import assert from "node:assert/strict";
import { Html, Layer, Schema } from "/vendor/effect-ui.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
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
import { releaseOutlet } from "/runtime/records/thread/surfaces.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { mountTree } from "./mount-tree.mjs";
import { servedState, servedThread } from "../served.mjs";

let count = 0;
const modules = {};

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
  const restore = provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...getService(ThreadActions),
      commands,
      releaseOutlet: (row) => releaseOutlet(row, commands.composition),
    }),
  );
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

/** Publish `threads`, each the messages of one thread about the element `section`
 *  names and whether the user resolved it, as the server's reading holds them, and
 *  place them on the page as it stands. */
export function serveThreads(section, threads) {
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: threads.map(({ messages, resolved = false }) =>
                servedThread(messages, {
                  anchor: { section },
                  seat: section,
                  ...(resolved
                    ? { resolved: { id: "closed", kind: "resolve", author: "user" } }
                    : {}),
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
    actionAnchor: null,
    saved: [],
  });
  return held;
}

/** Wait while the tasks queued now, and those they queue, run. */
export const turns = async (count = 10) => {
  for (let turn = 0; turn < count; turn++)
    await new Promise((resolve) => globalThis.setImmediate(resolve));
};
