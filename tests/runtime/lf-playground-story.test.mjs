/* The playground's update as stories (`Story`, effect/ui/testing): when what the user set
   is recorded, what a preset, a reset and their undo leave, and what a press sends, with
   no page behind it. A reading of the form (`Read`) stands for the author's HTML, which
   the browser suite drives. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  PlaygroundMessage as Message,
  Playground,
} from "../../packages/playground/widgets/lf-playground.js";

const children = (() => {
  const page = document.createElement("template");
  page.innerHTML = `<form><input name="title" value="Field note"><button>Use it</button></form>`;
  return walkSource(page.content, { declarations: {} });
})();

const verbs = ({ tune = null, choose = null, available = true } = {}) => ({
  tune: {
    action: tune && { id: "t" },
    detail: tune ? { values: tune } : {},
    available,
  },
  choose: {
    action: choose && { id: "c" },
    detail: choose ? { values: choose, changed: [] } : {},
    available,
    undoable: Boolean(choose),
  },
});

const START = { title: "Field note", tone: "quiet", width: "wide" };
// The form as it stands with `set` over what the page starts on.
const read = (set = {}, { start = START, by = "user", seen = 1 } = {}) =>
  Message.Read({
    fields: Object.entries(start).map(([name, value]) => ({
      name,
      kind: "text",
      value: name in set ? set[name] : value,
      start: value,
      form: name === "width" ? 1 : 0,
      sent: name !== "width",
      disabled: false,
    })),
    seen,
    by,
    only: null,
    needs: false,
    buttons: [],
  });

// What the tab keeps until the log has it is written at once.
const keep = (s) => {
  for (const { command } of [...s.pending])
    if (command.name.startsWith("leaf/Kept")) s.resolve(command, Component.noop);
};

/** @param {any} state @param {(s: any) => void} body */
const story = (state, body, kept) =>
  Effect.gen(function* () {
    const made = yield* Story.make(Playground, {
      state,
      id: "card",
      attrs: { id: "card", label: "Which card?" },
      children,
      ...(kept && { kept: { unsent: kept } }),
    });
    const s = {
      ...["props", "resolve"].reduce(
        (all, name) => ({
          ...all,
          [name]: (...args) => {
            made[name](...args);
            keep(made);
          },
        }),
        {},
      ),
      send(message) {
        made.send(message);
        keep(made);
      },
      get model() {
        return made.model;
      },
      get pending() {
        return made.pending;
      },
    };
    s.send(read({ ...state.tune.detail.values, ...kept }, { by: "page" }));
    body(s);
    for (const { command } of [...s.pending])
      s.resolve(
        command,
        command.name === "leaf/RecordAction" ? "admitted" : Component.noop,
      );
  }).pipe(Effect.scoped, Effect.runSync);

const pending = (s, name) =>
  s.pending.map(({ command }) => command).filter((command) => command.name === name);
const pause = (s) => {
  const [wait] = pending(s, "PlaygroundPause");
  assert.ok(wait, "nothing waits to be recorded");
  s.resolve(wait, Message.Paused());
};
const record = (s, answer = "admitted") => {
  const [action] = pending(s, "leaf/RecordAction");
  assert.ok(action, "nothing was recorded");
  s.resolve(action, answer);
  return action.args;
};

test("what the user set is recorded once they pause, and the rest is left to the author", () =>
  story(verbs(), (s) => {
    s.send(read({ title: "Ridge note" }));
    pause(s);
    assert.deepEqual(record(s), {
      verb: "tune",
      detail: { values: { title: "Ridge note" } },
      says: "Changed the playground's settings",
    });
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Ridge note" } }),
    }));
    // Put back to the page's own words, it follows the author again.
    s.send(read());
    pause(s);
    assert.deepEqual(record(s).detail, { values: {} });
  }));

test("an edit waits for a page that can record, and outlives a refusal", () =>
  story(
    verbs({ available: false }),
    (s) => {
      assert.deepEqual(s.model.mine, { title: "Ridge note" });
      s.send(Message.Paused());
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);
      s.props((current) => ({ ...current, state: verbs() }));
      s.send(Message.ReadLog());
      pause(s);
      record(s, "refused");
      assert.equal(s.model.unsent, true);
      assert.deepEqual(s.model.mine, { title: "Ridge note" });
    },
    { title: "Ridge note" },
  ));

test("another tab's settings and an undo replace what this one shows, but no unsent edit", () =>
  story(verbs({ tune: { tone: "loud" } }), (s) => {
    const log = (tune) => {
      s.props((current) => ({ ...current, state: verbs({ tune }) }));
      s.send(Message.ReadLog());
    };
    log({ tone: "calm" });
    assert.deepEqual(s.model.mine, { tone: "calm" });
    s.send(read({ tone: "calm", title: "Typing" }));
    log({ tone: "bold", width: "narrow" });
    assert.deepEqual(s.model.mine, { tone: "bold", width: "narrow", title: "Typing" });
  }));

test("a script's sums stand beside the user's settings, and what it clears comes back", () =>
  story(verbs({ tune: { title: "Ridge note", tone: "loud" } }), (s) => {
    s.send(read({ title: "", tone: "louder" }, { by: "script" }));
    assert.deepEqual(s.model.mine, { title: "Ridge note", tone: "louder" });
    assert.equal(s.model.unsent, false);
  }));

test("a preset and a reset each give back what they replaced", () =>
  story(verbs({ tune: { title: "Ridge note", width: "narrow" } }), (s) => {
    const mine = { title: "Ridge note", width: "narrow" };
    s.send(Message.PressedPreset({ query: "title=Field+note&tone=loud" }));
    assert.deepEqual(s.model.mine, { width: "narrow", tone: "loud" });
    s.send(read({ width: "narrow", tone: "loud" }));
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.model.mine, mine);
    // A reset is its own form's alone.
    s.send(Message.WasReset({ form: 0 }));
    s.send(read({ width: "narrow" }));
    assert.deepEqual(s.model.mine, { width: "narrow" });
    s.send(Message.WentBack({ form: 1 }));
    assert.deepEqual(s.model.mine, { width: "narrow" });
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.model.mine, mine);
  }));

test("a press sends the choices and not the scene, after what waits to be recorded", () =>
  story(verbs(), (s) => {
    s.send(read({ tone: "loud", width: "narrow" }));
    s.send(
      Message.Sent({
        button: { name: "act", value: "build" },
        says: { act: "Build it", summary: "A loud card." },
      }),
    );
    assert.deepEqual(record(s).detail, { values: { tone: "loud", width: "narrow" } });
    assert.deepEqual(record(s), {
      verb: "choose",
      detail: {
        values: { title: "Field note", tone: "loud", act: "build" },
        changed: ["tone"],
        says: { act: "Build it", summary: "A loud card." },
      },
      says: "Chose “Build it”",
    });
  }));

test("a value changed since it was sent is the user's, though the page has it too", () =>
  story(verbs({ choose: { title: "Field note", tone: "loud" } }), (s) => {
    s.send(read({ tone: "loud" }));
    s.send(read());
    assert.deepEqual(s.model.mine, { tone: "quiet" });
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.model.mine, { tone: "loud" });
  }));
