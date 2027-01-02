/* Served threads, workflows, activity and whole answers, as `/api/state` sends them.

   `pnpm run test:runtime` folds `tests/served-records.ts` once into a temporary file named
   by `LEAF_SERVED_RECORDS_FILE`; a direct single-file run folds it on import. Each record
   comes from the Bun server, so it carries every field the server sends. A test changes
   only the fields its case is about. Naming a field the server does not send throws: a test
   cannot state a record the runtime would never be handed. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RECORDS = JSON.parse(
  process.env.LEAF_SERVED_RECORDS_FILE
    ? readFileSync(process.env.LEAF_SERVED_RECORDS_FILE, "utf8")
    : execFileSync("bun", ["tests/served-records.ts"], {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
      }),
);

function served(kind, changes) {
  const record = structuredClone(RECORDS[kind]);
  for (const field of Object.keys(changes))
    if (!Object.hasOwn(record, field))
      throw new Error(`The server sends no ${kind} field ${field}`);
  return { ...record, ...changes };
}

// A thread holding `msgs`, opened by the first of them: nobody's turn, nothing unread,
// until `changes` say otherwise. One that stands on an `anchor` opened there, unless a
// message says where it was placed.
export const servedThread = ([first, ...rest], changes = {}) =>
  served("thread", {
    id: first.id,
    msgs: [
      changes.anchor && ![first, ...rest].some(({ anchor }) => anchor)
        ? { ...first, anchor: changes.anchor }
        : first,
      ...rest,
    ],
    ...changes,
  });

/** What `foldThreads` reads of an undo on its way that takes `id` back: one the log
 *  holds, or, with `unsent`, one still being sent at the press. */
export const undoing = (id, { unsent = false, closing = null } = {}) =>
  new Map([[id, { unsent, closing }]]);

/** A message as the server sends it: the agent's reply `id`, which says its id, but for
 *  what `extra` changes. */
export const servedMessage = (id, extra = {}) => ({
  id,
  kind: "reply",
  author: "agent",
  text: id,
  seq: 1,
  ts: "2026-03-01T12:00:00Z",
  ...extra,
});

// A workflow for a message the agent has not picked up yet.
export const servedWorkflow = (changes = {}) => served("workflow", changes);

// The activity of a page a live session holds, owing nothing; `counts` changes only
// the counts it names.
export function servedActivity({ counts = {}, ...changes } = {}) {
  const activity = served("activity", changes);
  for (const name of Object.keys(counts))
    if (!Object.hasOwn(activity.counts, name))
      throw new Error(`The server sends no activity count ${name}`);
  return { ...activity, counts: { ...activity.counts, ...counts } };
}

// The whole answer for a page with an empty log. An answer nests records, so
// `changes` reach into them: a record this answer sends with fields is changed
// field by field, and naming a field it lacks throws. Any other value is replaced:
// a list, a record sent empty (a map, such as `files`), or a null. Replacing a
// record or a list with a value of another kind throws. What a replaced list or
// map holds, and what replaces a null, go unchecked.
export const servedState = (changes = {}) =>
  nested(structuredClone(RECORDS.state), changes, "state");

const kind = (value) =>
  Array.isArray(value) ? "list" : value?.constructor === Object ? "record" : "value";
function nested(record, changes, path) {
  for (const [field, value] of Object.entries(changes)) {
    const at = `${path}.${field}`;
    if (!Object.hasOwn(record, field))
      throw new Error(`The server sends no ${path} field ${field}`);
    const held = record[field];
    if (kind(held) !== "value" && kind(value) !== kind(held))
      throw new Error(`The server sends ${at} as a ${kind(held)}`);
    record[field] =
      kind(held) === "record" && Object.keys(held).length > 0
        ? nested(held, value, at)
        : value;
  }
  return record;
}

// A whole served reading, `{ threads, workflows }`, whose premise is the named case.
export function servedReading(name) {
  if (!Object.hasOwn(RECORDS.readings, name))
    throw new Error(`served-records.ts folds no reading named ${name}`);
  return structuredClone(RECORDS.readings[name]);
}

// The Questions row naming `item`, a question unless `changes` says otherwise;
// `changes` set where it stands, for a test whose served reading states its questions
// and tasks by hand.
export const servedWorkListRow = (item, changes) =>
  served("question_row", { id: item.id, thread: item.thread, ...changes });

// An admitted edit, undo, duplicate-undo refusal, and revision sequence folded through the server.
export const servedGestureSequence = () => structuredClone(RECORDS.gestures);

// Each case in `tests/gesture_cases.json` folded before and after its gesture, with the
// page markup and composed registry the browser captures it under.
export const servedGestureCases = () => structuredClone(RECORDS.gesture_cases);

// Answers that complete a reading the browser holds, `{name, held, tail, whole}`:
// that reading, the answer to a request naming it, and the whole answer.
export const servedTails = () => structuredClone(RECORDS.tails);

// `state_definition_cases.json`'s pairs as the definitions the server records.
export const servedStateDefinitions = () => structuredClone(RECORDS.state_definitions);

// The composed registry for default + ui + table + playground, for in-process page folds.
export const servedRegistry = () => structuredClone(RECORDS.registry);
