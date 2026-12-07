/* For each case in `tests/gesture_cases.json`, the browser's prediction of a gesture,
   drawn before the server has read it, compared with the server's reading of the same
   gesture (root AGENTS.md, "Responsiveness").

   `tests/served_gestures.py` folds each case's log, and the log with the gesture, through
   admission. The test adopts the first reading in the semantic application, enqueues
   the gesture as the page sends it, and reads what the application then publishes:
   each thread's messages and whether it is resolved, each obligation record, which
   holds a widget's answered state and the update a send owes, and the rows on On Me,
   On <agent> and Done. It reads the same from the second reading as the server serves
   it. With the gesture's pending id replaced by the id the log gave it, the two agree
   except at the exact paths the case lists: under `differs` where the browser leaves a
   field to the server's reading by design, under `fails` where its prediction disagrees
   with the reading today. At a listed path the browser must still draw what the server
   served before the gesture, or null, and the reading something else, so the change
   that ends a difference also removes it from the table.

   On what the gesture drew, the log's `seq` and the browser's `pending` and
   `withdrawing` marks are never compared, since neither side can have the other's. The browser's clock reads the
   server's `now`, so a time the gesture predicts is compared. A thread's attention and
   unread versions are left out: apart from a thread the gesture opens, the browser
   keeps the server's reading of both until the log answers. */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { adoptRegistry } from "/runtime/state/registry.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import {
  loadMessageMarkdown,
  prepareAuthoredMessage,
} from "/runtime/records/thread/messages.js";
import { createSemanticApplication } from "/runtime/state/semantic-application.js";

const { registry, page, cases } = JSON.parse(
  execFileSync("uv", ["run", "tests/served_gestures.py"], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    encoding: "utf8",
  }),
);
adoptRegistry(registry);

/** The page's widgets as Leaf captures them before upgrade, and each message holding
 * markup as the page prepares it before adopting a reading (`host/state-application.js`):
 * its words, and the widgets it holds. */
async function captured(/** @type {any} */ served) {
  const revision = served.active.revision;
  const template = document.createElement("template");
  template.innerHTML = page;
  const authored = stageAuthoredStates(template.content);
  const descriptors = stageWidgetDescriptors(template.content, {
    kind: "page",
    revision,
  });
  const messageBodies = new Map();
  await loadMessageMarkdown();
  for (const { id: thread, msgs } of view(served).thread.threads) {
    const bodies = new Map();
    for (const message of msgs.filter((/** @type {any} */ { html }) => html)) {
      const prepared = await prepareAuthoredMessage(message, thread);
      bodies.set(message.id, { ...prepared.body, version: message.content_version });
      for (const [id, state] of prepared.authored) authored.set(id, state);
      for (const [id, descriptor] of prepared.descriptors)
        descriptors.set(id, descriptor);
    }
    messageBodies.set(thread, bodies);
  }
  return { revision, registry, authored, descriptors, messageBodies };
}

const view = (/** @type {any} */ served) =>
  served.browser.views[String(served.active.revision)];
const LISTS = ["on_user", "on_agent", "done"];
const without = (/** @type {Set<string>} */ fields) => (/** @type {object} */ record) =>
  Object.fromEntries(Object.entries(record).filter(([field]) => !fields.has(field)));
// A message's record leaves out the fields only its admission carries and adds those its
// drawing reads (`messageReading`, state/thread/model.ts), so each side drops its own.
const servedMessage = without(
  new Set([
    "html",
    "plainText",
    "attention",
    "session",
    "publication",
    "responds",
    "start",
    "title",
  ]),
);
const publishedMessage = without(
  new Set(["thread", "unread", "key", "body", "workflows", "reactions"]),
);

/** Threads, obligation records and rows by id: each thread's messages and `resolved`,
 * each obligation's record, and on each list the ids of its rows, with how many rows
 * carry each. */
function subjects(
  /** @type {any[]} */ threads,
  /** @type {(message: object) => object} */ message,
  /** @type {any[]} */ obligations,
  /** @type {Record<string, {id: string}[]>} */ queues,
) {
  /** @type {(rows: {id: string}[]) => Record<string, number>} */
  const counted = (rows) =>
    rows.reduce((counts, { id }) => ({ ...counts, [id]: (counts[id] ?? 0) + 1 }), {});
  return {
    threads: Object.fromEntries(
      threads.map(({ id, resolved, msgs }) => [
        id,
        { resolved, messages: msgs.map(message) },
      ]),
    ),
    obligations: Object.fromEntries(obligations.map((record) => [record.id, record])),
    queues: Object.fromEntries(LISTS.map((list) => [list, counted(queues[list])])),
  };
}
const served = (/** @type {any} */ reading) => {
  const { thread, obligations, queues } = view(reading);
  return subjects(thread.threads, servedMessage, obligations, queues);
};
const published = (/** @type {any} */ { effective }) =>
  subjects(
    effective.thread.collection.threads,
    publishedMessage,
    effective.obligations.all,
    effective.queues,
  );

// The fields that hold the user's or the agent's words rather than ids.
const WORDS = new Set(["text", "was"]);
/** `value` with each id `local` names, alone or ending a compound id such as
 * `update:<id>`, named `logged`, and without the marks the browser puts on what the
 * gesture drew: `pending` on its own record, which `local` names, and `withdrawing` on
 * a message it takes back. */
function renamed(
  /** @type {any} */ value,
  /** @type {string} */ local,
  /** @type {string} */ logged,
) {
  if (Array.isArray(value)) return value.map((item) => renamed(item, local, logged));
  if (value === null || typeof value !== "object")
    return value === local || (typeof value === "string" && value.endsWith(`:${local}`))
      ? value.slice(0, -local.length) + logged
      : value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) =>
      (key === "pending" && value.id === local) || key === "withdrawing"
        ? []
        : [
            [
              renamed(key, local, logged),
              WORDS.has(key) ? field : renamed(field, local, logged),
            ],
          ],
    ),
  );
}
/** `value` without the `seq` of the event `id` names. */
function unplaced(/** @type {any} */ value, /** @type {string} */ id) {
  if (Array.isArray(value)) return value.map((item) => unplaced(item, id));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) =>
      key === "seq" && value.id === id ? [] : [[key, unplaced(field, id)]],
    ),
  );
}

const kind = (/** @type {unknown} */ value) =>
  Array.isArray(value)
    ? "list"
    : value !== null && typeof value === "object"
      ? "record"
      : null;
/** @typedef {{path: string, predicted: unknown, read: unknown, before: unknown}} Difference */
/** Each dotted path at which `predicted` and `read` differ, with what each holds there
 * and what the server served there before the gesture: the deepest path at which both
 * hold records, or both lists. */
function differences(
  /** @type {any} */ predicted,
  /** @type {any} */ read,
  /** @type {any} */ before,
  path = "",
) {
  if (!kind(predicted) || kind(predicted) !== kind(read))
    return isDeepStrictEqual(predicted, read)
      ? []
      : [{ path, predicted, read, before }];
  return [...new Set([...Object.keys(predicted), ...Object.keys(read)])].flatMap(
    (key) =>
      /** @type {Difference[]} */ (
        differences(
          predicted[key],
          read[key],
          kind(before) ? before[key] : undefined,
          path ? `${path}.${key}` : key,
        )
      ),
  );
}
const shown = (/** @type {unknown} */ value) =>
  value === undefined ? "nothing" : JSON.stringify(value);

for (const { id, gesture, before, after, differs, fails } of cases)
  test(id, async () => {
    const unmoved = served(before);
    // A case whose gesture moves nothing compared here would pass whatever the browser
    // drew.
    assert.notDeepStrictEqual(served(after), unmoved);
    const app = createSemanticApplication();
    app.captureDocument({ ...app.peek().document, ...(await captured(before)) });
    assert.ok(app.adopt(before));
    // The page sends a gesture, then asks the widget it acts on for its word.
    const { answered, ...command } = gesture;
    const { localId } = app.enqueue(command, after.now);
    if (answered !== undefined) app.answer(command.attempt, () => answered);
    const receipt = after.events.find(
      (/** @type {{attempt?: string}} */ event) => event.attempt === command.attempt,
    );
    const predicted = renamed(published(app.peek()), localId, receipt.id);
    const read = unplaced(served(after), receipt.id);

    const differing = differences(predicted, read, unmoved);
    const listed = [...differs, ...fails].flatMap(
      (/** @type {{paths: string[]}} */ { paths }) => paths,
    );
    const said = (/** @type {Difference} */ { path, predicted, read }) =>
      `${path}: predicted ${shown(predicted)}, read ${shown(read)}`;
    assert.deepEqual(
      differing.filter(({ path }) => !listed.includes(path)).map(said),
      [],
      "The prediction differs from the reading at paths the case doesn't list",
    );
    assert.deepEqual(
      listed.filter(
        (path) => !differing.some((difference) => difference.path === path),
      ),
      [],
      "The prediction now agrees with the reading at these paths: remove them from the case",
    );
    // Where the case lists a difference, the browser draws what the server served
    // before the gesture, or null until the reading names it.
    assert.deepEqual(
      differing
        .filter(
          ({ path, predicted, before }) =>
            listed.includes(path) &&
            predicted !== null &&
            !isDeepStrictEqual(predicted, before),
        )
        .map(
          (difference) =>
            `${said(difference)}, served before ${shown(difference.before)}`,
        ),
      [],
      "The prediction draws something new at a path the case lists",
    );
  });
