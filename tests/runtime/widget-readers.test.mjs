/* A widget follows what its reactive reads pull through `get`, of each kind of fact a
   package reads from Leaf: it draws again when that fact moves, and not when another does. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  renderHost,
  widgetProps,
  PageHistory,
  boundFile,
  nameOf,
  readWork,
  says,
  readThreads,
} from "/runtime/leaf.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";
import { settled } from "./timing.mjs";

// The page's answer, with `changes` on its own record and `view` on its first view's.
const answer = (changes = {}, view = {}) => {
  const state = servedState(changes);
  Object.assign(state.browser.views[1], view);
  return state;
};

let tags = 0;
const modules = {};
// A widget showing what its atom reads, and how many times it has drawn.
function showing(read) {
  const tag = `lf-reads-${++tags}`;
  const counts = { draws: 0 };
  const Read = UiAtom.share(
    Atom.make((get) => String(read(get))),
    { name: `Read:${tag}`, schema: Schema.String },
  );
  const Shows = Html.component({
    name: "Shows",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
    reads: { said: Read },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      counts.draws++;
      return renderHost(h, (root) => root.children(h.output.children(h.reads.said)));
    },
  });
  modules[tag] = `widgets/${tag}.js`;
  adoptRegistry({
    $layer: { identity: `widget-readers-${tags}` },
    $modules: { ...modules },
    [tag]: {},
  });
  defineTestWidget(tag, Shows);
  const mount = (parent) => {
    const holder = document.createElement("div");
    parent.append(holder);
    const template = document.createElement("template");
    template.innerHTML = `<${tag}></${tag}>`;
    const tree = mountTree(holder, walkSource(template.content));
    return {
      said: () => holder.querySelector("output")?.textContent,
      unmount: () => {
        tree.close();
        holder.remove();
      },
    };
  };
  return { tag, counts, mount };
}

// Publishes an answer that moves only the agent's name, which none of these reads.
const unrelated = (changes, view) =>
  applicationState.adopt(answer({ ...changes, agent: "Another agent" }, view));

const comment = (/** @type {string} */ id) => ({
  id,
  seq: 1,
  ts: "2026-12-02T12:00:00+00:00",
  author: "user",
  revision: 1,
  kind: "comment",
  text: "A comment",
  attention: true,
  content_version: id,
});

async function follows({ read, before, moved, start = {}, startView = {}, move }) {
  applicationState.identify(1);
  applicationState.adopt(answer(start, startView));
  const { counts, mount } = showing(read);
  const mounted = mount(document.body);
  try {
    await settled();
    assert.equal(mounted.said(), before);
    const drawn = counts.draws;
    unrelated(start, startView);
    await settled();
    assert.equal(counts.draws, drawn, "a fact it doesn't read moved");
    await move();
    await settled();
    assert.equal(mounted.said(), moved);
    assert.equal(counts.draws, drawn + 1);
  } finally {
    mounted.unmount();
    applicationState.adopt(servedState());
  }
}

test("a widget reading the page's words follows them as they change", async () => {
  const words = document.createElement("p");
  words.textContent = "First words";
  document.body.append(words);
  try {
    await follows({
      read: (get) => says(get, words),
      before: "First words",
      moved: "Second words",
      move: () => {
        words.textContent = "Second words";
      },
    });
  } finally {
    words.remove();
  }
});

// When a seated widget mounts inside a part of the page, a name read from the words it
// draws follows them as it draws them.
test("a widget naming a part of the page follows the words a widget there draws as it mounts", async () => {
  const part = document.createElement("div");
  document.body.append(part);
  const drawing = showing(() => "Drawn words");
  let mountedChild = null;
  try {
    await follows({
      read: (get) => nameOf(get, part),
      before: "",
      moved: "Drawn words",
      move: async () => {
        mountedChild = drawing.mount(part);
        await settled();
      },
    });
  } finally {
    mountedChild?.unmount();
    part.remove();
  }
});

test("a widget reading the questions and tasks follows them", async () => {
  const task = {
    id: "t1",
    source: { kind: "task", id: "t1", subject: { kind: "page" } },
    thread: null,
    message: null,
    prompt: { text: "Check the page", target: null },
    answer: null,
    end: null,
    next_actor: "agent",
    state: "waiting",
    reason: null,
    outcome: null,
    answered: false,
  };
  await follows({
    read: (get) =>
      readWork(get)
        .all.map((item) => item.id)
        .join(),
    before: "",
    moved: "t1",
    move: () => applicationState.adopt(answer({}, { tasks: [task] })),
  });
});

test("a widget reading the threads follows them", async () => {
  await follows({
    read: (get) => readThreads(get).threads.length,
    before: "0",
    moved: "1",
    move: () =>
      applicationState.adopt(
        answer({}, { thread: { threads: [servedThread([comment("c1")])] } }),
      ),
  });
});

test("a widget reading the page's history follows its events and versions", async () => {
  const event = {
    id: "e1",
    seq: 1,
    ts: "2026-12-02T12:00:00+00:00",
    author: "user",
    kind: "comment",
  };
  await follows({
    read: (get) => {
      const { events, versions } = get(PageHistory.atom);
      return `${events.length}:${versions.map((v) => v.version).join(",")}`;
    },
    before: "0:",
    moved: "1:2",
    move: () =>
      applicationState.adopt(
        answer({
          browser: { history: [event] },
          versions: [
            {
              version: 2,
              revision: 2,
              url: "versions/v2.html",
              text: "Second",
              ts: "2026-12-02T12:00:00+00:00",
            },
          ],
        }),
      ),
  });
});

test("a widget reading a bound file's label follows it", async () => {
  await follows({
    read: (get) => boundFile(get, "notes").label ?? "none",
    before: "none",
    moved: "notes.md",
    move: () =>
      applicationState.adopt(answer({ files: { notes: { label: "notes.md" } } })),
  });
});
