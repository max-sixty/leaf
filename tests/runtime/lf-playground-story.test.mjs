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
  page.innerHTML = `<form><input name="title" value="Field note"><button name="act" value="build">Build it</button><button name="act" value="hold">Hold</button></form>`;
  return walkSource(page.content, { declarations: {} });
})();

// The page shows an act recorded at once.
const show = (made) => {
  for (const { command } of made.pending) {
    const { verb, detail } = command.args ?? {};
    if (command.name !== "leaf/RecordAction" || verb !== "tune" || shown.has(command))
      continue;
    shown.add(command);
    const units = Object.fromEntries(
      Object.keys(detail.values).map((name) => [name, { action: { id: "t" }, detail }]),
    );
    made.props((props) => {
      const { tune } = props.state;
      const now = { ...tune, units: { ...tune.units, ...units } };
      return { ...props, state: { ...props.state, tune: now } };
    });
  }
};
const shown = new WeakSet();
const verbs = ({ tune = null, choose = null, available = true } = {}) => ({
  tune: {
    units: Object.fromEntries(
      Object.entries(tune ?? {}).map(([name, value]) => [
        name,
        { action: { id: "t" }, detail: { values: { [name]: value } } },
      ]),
    ),
    available,
    through: 0,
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
const read = (set = {}, { start = START, by = "user", seen = 1, over = {} } = {}) =>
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
    over,
    only: null,
    needs: false,
    buttons: [
      { says: "Build it", value: "build", shut: false },
      { says: "Hold", value: "hold", shut: false },
    ],
  });

// What the tab keeps until the log has it is written at once.
const keep = (s) => {
  for (const { command } of [...s.pending])
    if (command.name.startsWith("leaf/Kept")) {
      const { arg, value } = command.args;
      s.resolve(command, Component.noop);
      s.props((props) => ({ ...props, kept: { ...props.kept, [arg.name]: value } }));
    }
};

/** @param {any} state @param {(s: any) => void} body */
const story = (state, body, kept) =>
  Effect.gen(function* () {
    const made = yield* Story.make(Playground, {
      state,
      id: "card",
      attrs: { id: "card", label: "Which card?" },
      children,
      ...(kept && { kept: { edits: { edits: kept, since: 0 } } }),
    });
    const s = {
      ...["props", "resolve"].reduce(
        (all, name) => ({
          ...all,
          [name]: (...args) => {
            made[name](...args);
            keep(made);
            show(made);
          },
        }),
        {},
      ),
      // The user goes on while what they did is on its way.
      send(message) {
        for (const { command } of made.pending) made.keepPending(command);
        made.send(message);
        keep(made);
        show(made);
      },
      /** The values that are the user's. */
      get mine() {
        const { units } = made.current.props.state.tune;
        const logged = Object.entries(units).map(([name, { detail }]) => [
          name,
          detail.values[name],
        ]);
        const all = Object.entries({
          ...Object.fromEntries(logged),
          ...made.model.edits,
        });
        return Object.fromEntries(all.filter(([, value]) => value !== null));
      },
      get model() {
        return made.model;
      },
      get pending() {
        return made.pending;
      },
    };
    s.send(read(s.mine, { by: "page" }));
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
  assert.ok(Object.keys(s.model.edits).length, "nothing waits to be recorded");
  s.send(Message.Paused());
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
      says: "Changed “Which card?”",
      through: 0,
    });
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Ridge note" } }),
    }));
    // Put back to the page's own words, it follows the author again.
    s.send(read());
    pause(s);
    assert.deepEqual(record(s).detail, { values: { title: null } });
  }));

// The log as it stands with `tune` and `choose` recorded.
const log = (s, recorded) => {
  s.props((current) => ({ ...current, state: verbs(recorded) }));
};

test("an edit waits for a page that can record", () =>
  story(
    verbs({ available: false }),
    (s) => {
      assert.deepEqual(s.mine, { title: "Ridge note" });
      s.send(Message.Paused());
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);
      log(s, {});
      pause(s);
      assert.deepEqual(record(s).detail, { values: { title: "Ridge note" } });
    },
    { title: "Ridge note" },
  ));

test("a setting the author has taken up stays the user's as they change another", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    const start = { ...START, title: "Ridge note" };
    s.send(read({}, { start, by: "page" }));
    s.send(read({ width: "narrow" }, { start }));
    assert.deepEqual(s.mine, { title: "Ridge note", width: "narrow" });
  }));

test("another tab's settings and an undo replace what this one shows, but no unsent edit", () =>
  story(verbs({ tune: { tone: "loud" } }), (s) => {
    log(s, { tune: { tone: "calm" } });
    assert.deepEqual(s.mine, { tone: "calm" });
    s.send(read({ tone: "calm", title: "Typing" }));
    log(s, { tune: { tone: "bold", width: "narrow" } });
    assert.deepEqual(s.mine, { tone: "bold", width: "narrow", title: "Typing" });
  }));

test("a preset and a reset each give back what they replaced", () =>
  story(verbs({ tune: { title: "Ridge note", width: "narrow" } }), (s) => {
    const mine = { title: "Ridge note", width: "narrow" };
    s.send(Message.PressedPreset({ query: "title=Field+note&tone=loud" }));
    assert.deepEqual(s.mine, { width: "narrow", tone: "loud" });
    s.send(read({ width: "narrow", tone: "loud" }));
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, mine);
    // A reset is its own form's alone.
    s.send(Message.WasReset({ form: 0 }));
    s.send(read({ width: "narrow" }));
    assert.deepEqual(s.mine, { width: "narrow" });
    s.send(Message.WentBack({ form: 1 }));
    assert.deepEqual(s.mine, { width: "narrow" });
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, mine);
  }));

test("the presets tried one after another give back what stood before them all", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    s.send(Message.PressedPreset({ query: "title=One&tone=loud", time: 1000 }));
    s.send(read({ title: "One", tone: "loud" }));
    s.send(Message.PressedPreset({ query: "title=Two", time: 2000 }));
    s.send(read({ title: "Two", tone: "loud" }));
    // The scene is the other form's, and changing it leaves the way back standing.
    s.send(read({ title: "Two", tone: "loud", width: "narrow" }));
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { title: "Ridge note", width: "narrow" });
  }));

const press = (button, { entered = false, time = 5000, spoken = {} } = {}) =>
  Message.Submitted({ button, entered, time, spoken });

test("a press sends the choices and not the scene, after what waits to be recorded", () =>
  story(verbs(), (s) => {
    s.send(read({ tone: "loud", width: "narrow" }));
    s.send(press(0, { spoken: { summary: "A loud card." } }));
    const set = { tone: "loud", width: "narrow" };
    assert.deepEqual(record(s).detail, { values: set });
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
    assert.deepEqual(s.mine, { tone: "quiet" });
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { tone: "loud" });
  }));

test("a preset or a reset after a choice was sent is one change, and gives back what it replaced", () => {
  const sent = { title: "Field note", tone: "loud" };
  const reading = verbs({ tune: { tone: "loud" }, choose: sent });
  // The page starts on a quiet tone, which is the user's again once they sent a loud one.
  story(reading, (s) => {
    const preset = (time) =>
      Message.PressedPreset({ query: "tone=quiet&title=Two", time });
    s.send(preset(1000));
    s.send(read({ title: "Two" }));
    assert.deepEqual(s.model.edits, {});
    s.send(preset(3000));
    assert.deepEqual(s.mine, { tone: "loud" });
  });
  story(reading, (s) => {
    s.send(read({ tone: "loud", title: "Two" }));
    s.send(Message.WasReset({ form: 0 }));
    s.send(read());
    assert.deepEqual(s.model.edits, {});
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { tone: "loud", title: "Two" });
  });
  // What was sent is the page's own again, so going back to it leaves nothing to record.
  story(verbs({ choose: { ...sent, tone: "quiet" } }), (s) => {
    s.send(read({ tone: "loud" }));
    s.send(Message.WentBack({ form: 0 }));
    s.send(read());
    assert.deepEqual(s.mine, {});
    assert.deepEqual(s.model.edits, {});
  });
});

test("a press takes back the answer it gave, but Enter and a double press don't", () =>
  story(verbs({ choose: { title: "Field note", tone: "quiet", act: "hold" } }), (s) => {
    s.send(press(1, { entered: true }));
    assert.deepEqual(pending(s, "leaf/TakeBack"), []);
    s.send(press(1));
    assert.equal(pending(s, "leaf/TakeBack").length, 1);
    s.send(press(1, { time: 5100 }));
    assert.deepEqual(pending(s, "leaf/RecordAction"), []);
  }));

test("Enter sends the answer the user gave again, and a press the button pressed", () => {
  for (const [entered, act] of [
    [true, "hold"],
    [false, "build"],
  ])
    story(
      verbs({ choose: { title: "Field note", tone: "quiet", act: "hold" } }),
      (s) => {
        s.send(read({ title: "Newer" }));
        s.send(press(0, { entered }));
        record(s);
        assert.equal(record(s).detail.values.act, act);
      },
    );
});
