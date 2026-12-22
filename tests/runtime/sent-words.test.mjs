// Which of the words typed in a widget's field the agent has (records/carry.js,
// `agentHas`), read from the log a tab holds.
import "./dom.mjs";
import assert from "./assert.mjs";
import test from "node:test";
import { agentHas } from "/runtime/records/carry.js";
import { adoptRegistry } from "/runtime/state/registry.js";

const detail = {
  properties: { values: { type: "object", propertyNames: { pattern: "^[a-z]+$" } } },
};
adoptRegistry({
  "lf-form": { verbs: { tune: { detail, unsent: true }, choose: { detail } } },
});

let events = 0;
const act = (verb, note, answered, cost = "") => ({
  kind: "action",
  id: `e${++events}`,
  widget: "dinners",
  verb,
  detail: { values: { note, cost }, changed: ["note"] },
  answered,
});
const undo = ({ id }) => ({ kind: "undo", id: `e${++events}`, undoes: id });
const has = (words, log, record = {}) =>
  agentHas(
    { authoritative: { events: log } },
    { words, widget: "dinners", tag: "lf-form", field: "note", ...record },
  );

test("the agent has the words of a field's last send, and none typed since", () => {
  const typed = act("tune", "soup", false);
  const sent = act("choose", "soup", true);
  assert.equal(has("soup", [typed]), false);
  assert.equal(has("soup", [typed, sent]), true);
  assert.equal(has("stew", [typed, sent, act("tune", "stew", true)]), false);
  assert.equal(has("soup", [typed, sent, undo(sent)]), false);
  const updated = act("choose", "stew", true);
  assert.equal(has("stew", [typed, sent, updated]), true);
  assert.equal(has("soup", [typed, sent, updated]), false);
});

test("the same answer to a question asked again is unsent until it is sent", () => {
  const log = [act("choose", "soup", true), act("tune", "soup", false)];
  assert.equal(has("soup", log), false);
  assert.equal(has("soup", [...log, act("choose", "soup", true)]), true);
});

test("another tab's edit of another field leaves sent words sent", () => {
  const log = [act("choose", "soup", true), act("tune", "", false, "five")];
  assert.equal(has("soup", log), true);
});

test("a number is sent as the number the words are, and only in the declared map", () => {
  assert.equal(has("50.00", [act("choose", 50, true)]), true);
  assert.equal(has("1", [act("choose", "5", true)], { field: "length" }), false);
});

test("words of a widget nothing declares, or of none, are kept", () => {
  const log = [act("choose", "soup", true)];
  assert.equal(has("soup", log, { tag: "lf-gone" }), false);
  assert.equal(has("soup", log, { widget: undefined }), false);
});
