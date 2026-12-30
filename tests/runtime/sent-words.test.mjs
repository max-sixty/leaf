// Which of the words typed in a widget's field the agent has (records/form-preservation.js,
// `agentHas`), read from the log a tab holds.
import assert from "node:assert/strict";
import test from "node:test";
import { agentHas } from "/runtime/records/form-preservation.js";
import { adoptRegistry } from "/runtime/state/registry.js";

const detail = {
  properties: { values: { type: "object", propertyNames: { pattern: "^[a-z]+$" } } },
};
// `tune` is quiet, as a playground's settings are, and `choose` sends them.
adoptRegistry({
  "lf-form": {
    question: "choose",
    verbs: { tune: { detail }, choose: { detail } },
  },
});

let events = 0;
const act = (verb, note, cost = "") => ({
  kind: "action",
  id: `e${++events}`,
  seq: events,
  widget: "dinners",
  verb,
  detail: { values: { note, cost }, changed: ["note"] },
  meaning: verb === "choose" ? { answer: null } : {},
});
const undo = ({ id }) => ({ kind: "undo", id: `e${++events}`, undoes: id });
// The user's answer cleared, and an answer a revision has asked again since.
const clear = () => ({
  ...act("choose"),
  detail: { value: null },
  meaning: {},
});
const askedAgain = (answer) => ({ ...answer, meaning: {} });
// The page over `log`: the last act on each verb is in force, but for those undone.
const rootOf = (log) => {
  const undone = new Set(log.map(({ undoes }) => undoes));
  const standing = new Map(
    log
      .filter(({ kind, id }) => kind === "action" && !undone.has(id))
      .map((e) => [e.verb, { e }]),
  );
  return {
    authoritative: { events: log },
    effective: {
      widgets: new Map([["dinners", { entries: [...standing.values()] }]]),
    },
  };
};
const has = (words, log, record = {}) =>
  agentHas(rootOf(log), {
    words,
    widget: "dinners",
    tag: "lf-form",
    field: "note",
    ...record,
  });

test("the agent has the words of a field's last send, and none typed since", () => {
  const typed = act("tune", "soup");
  const sent = act("choose", "soup");
  assert.equal(has("soup", [typed]), false);
  assert.equal(has("soup", [typed, sent]), true);
  assert.equal(has("stew", [typed, sent, act("tune", "stew")]), false);
  assert.equal(has("soup", [typed, sent, undo(sent)]), false);
  const updated = act("choose", "stew");
  assert.equal(has("stew", [typed, sent, updated]), true);
  assert.equal(has("soup", [typed, sent, updated]), false);
});

// Words Leaf can't be sure the agent has are kept for the user (SOUL.md).
test("words typed here are unsent once an answer from another tab replaces the one that said them", () => {
  const sent = act("choose", "soup");
  const theirs = act("choose", "stew");
  assert.equal(has("soup", [sent, theirs]), false);
  // The other tab's answer arrives before these words were ever sent.
  assert.equal(has("soup", [act("tune", "soup"), theirs]), false);
  assert.equal(has("soup", [sent, theirs, undo(theirs)]), true);
  assert.equal(has("soup", [sent, clear()]), false);
});

test("the same answer to a question asked again is unsent until it is sent", () => {
  const log = [askedAgain(act("choose", "soup")), act("tune", "soup")];
  assert.equal(has("soup", log), false);
  assert.equal(has("soup", [...log, act("choose", "soup")]), true);
});

test("another tab's edit of another field leaves sent words sent", () => {
  const log = [act("choose", "soup"), act("tune", "", "five")];
  assert.equal(has("soup", log), true);
});

test("a number is sent as the number the words are, and only in the declared map", () => {
  assert.equal(has("50.00", [act("choose", 50)]), true);
  assert.equal(has("1", [act("choose", "5")], { field: "length" }), false);
});

test("words of a widget nothing declares, or of none, are kept", () => {
  const log = [act("choose", "soup")];
  assert.equal(has("soup", log, { tag: "lf-gone" }), false);
  assert.equal(has("soup", log, { widget: undefined }), false);
});
