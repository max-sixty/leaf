/* A widget follows what its `inputs` read through `get`, of each kind of fact a package
   reads from Leaf: it draws again when that fact moves, and not when another does. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import {
  boundFile,
  nameOf,
  readHistory,
  readObligations,
  says,
} from "/runtime/widget-api.js";
import { readThreads } from "/runtime/threads.js";
import { setMounted } from "/runtime/host/mounted.js";
import { widgetMounted } from "/runtime/host/widget-controller.js";
import { readThreads as readPlacedThreads } from "/runtime/records/thread/placement.js";
import { applicationState, presentDocument } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// The page's answer, with `changes` on its own record and `view` on its first view's.
const answer = (changes = {}, view = {}) => {
  const state = servedState(changes);
  Object.assign(state.browser.views[1], view);
  return state;
};

let tags = 0;
// A widget showing what its inputs read, and how many times it has drawn.
function showing(read) {
  const tag = `lf-reads-${++tags}`;
  const counts = { draws: 0 };
  const Shows = Html.component({
    name: "Shows",
    props: Schema.Struct({ ...widgetProps, said: Schema.String }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => {
      counts.draws++;
      return h.output.children(h.props.said);
    },
  });
  defineWidget(tag, Shows, {
    inputs: (_host, { get }) => ({ said: String(read(get)) }),
  });
  const element = document.createElement(tag);
  const said = () => element.querySelector("output")?.textContent;
  return { element, counts, said };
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
  const { element, counts, said } = showing(read);
  document.body.append(element);
  try {
    await settled();
    assert.equal(said(), before);
    const drawn = counts.draws;
    unrelated(start, startView);
    await settled();
    assert.equal(counts.draws, drawn, "a fact it doesn't read moved");
    await move();
    await settled();
    assert.equal(said(), moved);
    assert.equal(counts.draws, drawn + 1);
  } finally {
    element.remove();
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

// Once a widget Leaf drives has drawn, element-integration.js says so (`widgetMounted`),
// and a name read from the words it drew follows them. The widget drawing here says it
// as such a widget would.
test("a widget naming a part of the page follows the words a widget there draws as it mounts", async () => {
  const part = document.createElement("div");
  document.body.append(part);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ invalidateDom: presentDocument })
    ),
  );
  const drawing = showing(() => "Drawn words");
  try {
    await follows({
      read: (get) => nameOf(get, part),
      before: "",
      moved: "Drawn words",
      move: async () => {
        part.append(drawing.element);
        await settled();
        widgetMounted();
      },
    });
  } finally {
    part.remove();
    setMounted(/** @type {any} */ (null));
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
        region === undefined ? readPlacedThreads(get) : readPlacedThreads(get, region),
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
    move: () => applicationState.adopt(answer({ browser: { history: [event] } })),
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
