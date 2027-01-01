// A page widget whose view draws an outlet for the threads about it (`ThreadCards`), as
// a package widget does, mounted on the page; a thread's card drawn alone, as a surface
// draws it (`mountCard`); and the threads the server's reading holds about it.
import assert from "node:assert/strict";
import { Atom, Html, Layer, Schema } from "/vendor/effect-ui.js";
import { renderHost, widgetProps, ThreadCards } from "/runtime/leaf.js";
import { ThreadCard } from "/runtime/records/thread/card.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { threadStateAtom } from "/runtime/records/thread/state.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { servedState, servedThread } from "../served.mjs";

let count = 0;
const modules = {};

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

/** Bind seated-thread helpers (`mountSeat`, `mountCard`, `serveThreads`) to an explicit
 *  boot fixture.
 * @param {ReturnType<import("./boot.mjs").openBoot>} fixture */
export function seatedThreads(fixture) {
  // Layer supplying `commands` as the acts threads' cards take (`ThreadActions`).
  const commandsLayer = (commands) =>
    Layer.succeed(ThreadActions, {
      ...fixture.get(ThreadActions),
      commands,
    });

  /** Mount the page widget `id`, whose view draws an outlet for the threads about it,
   *  with `commands` as the acts its threads' cards take (`ThreadActions`). Gives,
   *  once the widget has drawn, its element and what takes it down. */
  async function mountSeat(id, commands, { layer = Layer.empty } = {}) {
    const tag = `lf-seat-test-${++count}`;
    modules[tag] = `widgets/${tag}.js`;
    adoptRegistry({
      $layer: { identity: `seat-${tag}` },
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
          renderHost(h, (root) =>
            root.children(ThreadCards(h, { key: "seat", props: {} })),
          ),
      }),
    );
    const holder = document.createElement("div");
    document.body.append(holder);
    const template = document.createElement("template");
    template.innerHTML = `<${tag} id="${id}"></${tag}>`;
    const tree = fixture.mountTree(holder, walkSource(template.content), {
      layer: Layer.merge(commandsLayer(commands), layer),
    });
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
      },
    };
  }

  /** Draw the card of the thread `key` names in a box of its own on the page, as the
   *  surface `surface` draws it, with `commands` as the acts it takes (`ThreadActions`).
   *  Gives the box and what takes the card down. */
  function mountCard(key, commands, { surface = "margin" } = {}) {
    const host = document.createElement("div");
    document.body.append(host);
    const view = fixture.mountChrome(
      CardHost,
      host,
      Atom.make({ thread: key, surface }),
      {
        layer: commandsLayer(commands),
      },
    );
    return {
      host,
      end() {
        view.close();
        host.remove();
      },
    };
  }

  /** Publish `threads`, each the messages of one thread about the element `section`
   *  names, whether the user resolved it, and any other field the server sends of it
   *  (`servedThread`), as the server's reading holds them, and place them on the page as
   *  it stands. */
  function serveThreads(section, threads) {
    applicationState.identify(1);
    applicationState.adopt(
      servedState({
        browser: {
          views: {
            1: {
              thread: {
                threads: threads.map(({ messages, resolved, ...fields }) =>
                  servedThreadAbout(section, messages, { resolved, ...fields }),
                ),
              },
            },
          },
        },
      }),
    );
    pageScriptsRan.set(true);
    const held = readAtom(threadStateAtom).collection.threads;
    fixture.placeThreads({
      threads: held,
      pending: null,
      saved: [],
    });
    return held;
  }

  return { mountSeat, mountCard, serveThreads };
}

/** A message of a thread about the element `section` names: the user's comment, or
 *  the agent's reply where `author` is the agent; the first anchors the thread. */
export const said = (
  id,
  section,
  { author = "user", seq = 1, ts = "2026-03-01T12:00:00Z", text = "Seat me" } = {},
) => ({
  id,
  kind: author === "user" ? "comment" : "reply",
  author,
  text,
  ...(seq === 1 ? { anchor: { element: section } } : {}),
  seq,
  ts,
});

/** The served thread of `messages` about the element `section` names, which a seat
 *  there draws, resolved by the user where `resolved`, with any other field the server
 *  sends of it. */
export const servedThreadAbout = (
  section,
  messages,
  { resolved = false, ...fields } = {},
) =>
  servedThread(messages, {
    anchor: { element: section },
    outlet: section,
    ...(resolved
      ? { resolved: { id: "closed", kind: "resolve", author: "user" } }
      : {}),
    ...fields,
  });

/** Stand every element's box on screen until the test `t` ends, as held news needs to
 *  wait where its growth would be seen. */
export function boxesOnScreen(t) {
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  t.after(() => {
    Element.prototype.getBoundingClientRect = real;
  });
}
