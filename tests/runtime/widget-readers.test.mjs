/* A widget follows what its reactive reads pull through `get`, of each kind of fact a
   package reads from Leaf: it draws again when that fact moves, and not when another does. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import "/runtime/host/widget-seat.js";
import { mountTree, walkSource } from "/runtime/readings/authored-tree.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  boundFile,
  nameOf,
  readHistory,
  readObligations,
  says,
} from "/runtime/widget-api.js";
import { readThreads } from "/runtime/threads.js";
import { setMounted } from "/runtime/host/mounted.js";
import { readThreads as readPlacedThreads } from "/runtime/records/thread/placement.js";
import {
  applicationState,
  presentDocument,
} from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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
      return h.output.children(h.reads.said);
    },
  });
  modules[tag] = `widgets/${tag}.js`;
  adoptRegistry({
    $layer: { generation: `widget-readers-${tags}` },
    $modules: { ...modules },
    [tag]: {},
  });
  defineWidget(tag, Shows);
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

async function follows({
  read,
  before,
  moved,
  start = {},
  startView = {},
  move,
}) {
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

test("a widget reading the page's words follows them as the page is presented", async () => {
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
        return presentDocument();
      },
    });
  } finally {
    words.remove();
  }
});

// When a seated widget mounts inside a part of the page, a name read from the words it
// draws follows them once the document is presented.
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
        await presentDocument();
      },
    });
  } finally {
    mountedChild?.unmount();
    part.remove();
  }
});

test("a widget reading the obligations follows them", async () => {
  const record = {
    id: "todo:t1",
    source: { kind: "todo", id: "t1", subject: { kind: "page" } },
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
      readObligations(get)
        .all.map((item) => item.id)
        .join(),
    before: "",
    moved: "todo:t1",
    move: () => applicationState.adopt(answer({}, { obligations: [record] })),
  });
});

test("a widget reading the threads follows them", async () => {
  setMounted(
    /** @type {any} */ ({
      readThreads: (get, region) =>
        region === undefined
          ? readPlacedThreads(get)
          : readPlacedThreads(get, region),
    }),
  );
  try {
    await follows({
      read: (get) => readThreads(get).threads.length,
      before: "0",
      moved: "1",
      move: () =>
        applicationState.adopt(
          answer({}, { thread: { threads: [servedThread([comment("c1")])] } }),
        ),
    });
  } finally {
    setMounted(null);
  }
});

test("a widget reading the page's history follows it", async () => {
  const event = {
    id: "e1",
    seq: 1,
    ts: "2026-12-02T12:00:00+00:00",
    author: "user",
    kind: "comment",
  };
  await follows({
    read: (get) => readHistory(get).events.length,
    before: "0",
    moved: "1",
    move: () =>
      applicationState.adopt(answer({ browser: { history: [event] } })),
  });
});

test("a widget reading a bound file's label follows it", async () => {
  await follows({
    read: (get) => boundFile(get, "notes").label ?? "none",
    before: "none",
    moved: "notes.md",
    move: () =>
      applicationState.adopt(
        answer({ files: { notes: { label: "notes.md" } } }),
      ),
  });
});
