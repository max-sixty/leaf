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

const verbs = ({ tune = null, scripted, choose = null, available = true } = {}) => ({
  tune: {
    action: tune && { id: "t" },
    detail: tune ? { values: tune, scripted } : {},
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
// Settings as the widget holds them, set by hand, and their values.
const byHand = (values) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, { value, scripted: false }]),
  );
const valuesIn = (held) =>
  Object.fromEntries(Object.entries(held).map(([name, { value }]) => [name, value]));

// The form as it stands with `set` over what the page starts on, once the user has set
// `hand` themselves, or else the last of them.
const read = (
  set = {},
  {
    start = START,
    by = "user",
    seen = 1,
    over = {},
    hand = by === "user" ? (Object.keys(set).at(-1) ?? null) : null,
  } = {},
) =>
  Message.Read({
    fields: Object.entries(start).map(([name, value]) => ({
      name,
      kind: "text",
      value: name in set ? set[name] : value,
      start: value,
      answers: name === "tone",
      form: name === "width" ? 1 : 0,
      sent: name !== "width",
      disabled: false,
    })),
    seen,
    by,
    over,
    hand,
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
      ...(kept && {
        kept: {
          mine: byHand(kept),
          logged: byHand(state.tune.detail.values ?? {}),
        },
      }),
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
      // The user goes on while what they did is on its way.
      send(message) {
        for (const { command } of made.pending) made.keepPending(command);
        made.send(message);
        keep(made);
      },
      get model() {
        return made.model;
      },
      get mine() {
        return valuesIn(made.model.mine);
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
      says: "Changed “Which card?”",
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

// The log as it stands with `tune` and `choose` recorded.
const log = (s, recorded) => {
  s.props((current) => ({ ...current, state: verbs(recorded) }));
  s.send(Message.ReadLog());
};

test("an edit waits for a page that can record, and outlives a refusal", () =>
  story(
    verbs({ available: false }),
    (s) => {
      assert.deepEqual(s.mine, { title: "Ridge note" });
      s.send(Message.Paused());
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);
      log(s, {});
      pause(s);
      // The page shows the edit recorded at once, and takes it back as it is refused.
      log(s, { tune: { title: "Ridge note" } });
      log(s, {});
      assert.deepEqual(s.mine, {});
      record(s, "refused");
      assert.equal(s.model.unsent, true);
      assert.deepEqual(s.mine, { title: "Ridge note" });
    },
    { title: "Ridge note" },
  ));

test("settings refused over another device's go again over them", () =>
  story(verbs({ tune: { tone: "calm" } }), (s) => {
    s.send(read({ tone: "calm", width: "narrow" }));
    pause(s);
    log(s, { tune: { tone: "calm", width: "narrow" } });
    // Another change, made before the first is answered, holds the first one too.
    s.send(read({ tone: "loud", width: "narrow" }, { hand: "tone" }));
    pause(s);
    log(s, { tune: { tone: "loud", width: "narrow" } });
    record(s, "refused");
    assert.equal(s.model.unsent, false);
    log(s, { tune: { tone: "calm", title: "Typed there" } });
    record(s, "refused");
    const all = { tone: "loud", width: "narrow", title: "Typed there" };
    assert.deepEqual(s.mine, all);
    pause(s);
    log(s, { tune: all });
    assert.deepEqual(record(s).detail, { values: all });
    assert.equal(s.model.unsent, false);
  }));

test("settings sent after a reload outlive a refusal over another device's", () => {
  const state = verbs({ tune: { tone: "loud" } });
  const mine = { tone: "loud", title: "Ridge note" };
  story(
    state,
    (s) => {
      s.send(Message.Paused());
      // The other device puts the form back to how the page starts it.
      log(s, {});
      record(s, "refused");
      assert.deepEqual(s.mine, { title: "Ridge note" });
      pause(s);
      record(s);
    },
    mine,
  );
});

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

test("a script replaces what it worked out, and nothing the user set by hand", () => {
  const recorded = { title: "Ridge note", tone: "loud" };
  story(verbs({ tune: recorded, scripted: ["tone"] }), (s) => {
    const { mine: over } = s.model;
    s.send(read({ title: "Its own", tone: "louder" }, { by: "script", over }));
    assert.deepEqual(s.mine, { title: "Ridge note", tone: "louder" });
    assert.equal(s.model.unsent, false);
    // Set by hand it is the user's, until a script answers their next act with another.
    s.send(read({ title: "Ridge note", tone: "quieter" }));
    pause(s);
    const theirs = { title: "Ridge note", tone: "quieter" };
    assert.deepEqual(record(s).detail, { values: theirs });
    s.send(read({ tone: "loudest", title: "Next" }));
    pause(s);
    assert.deepEqual(record(s).detail, {
      values: { tone: "loudest", title: "Next" },
      scripted: ["tone"],
    });
    // So is the page's own value, which the script would replace were it not recorded.
    s.send(read({ title: "Next", tone: "quiet" }));
    pause(s);
    assert.deepEqual(record(s).detail, { values: { title: "Next", tone: "quiet" } });
  });
});

test("Undo gives back what a preset or a reset replaced", () =>
  story(
    verbs({ tune: { title: "Ridge note", width: "narrow" }, scripted: ["title"] }),
    (s) => {
      const { mine } = s.model;
      s.send(Message.PressedPreset({ query: "title=Field+note&tone=loud" }));
      assert.deepEqual(s.mine, { width: "narrow", tone: "loud" });
      s.send(read({ width: "narrow", tone: "loud" }));
      s.send(Message.WentBack({ form: 0 }));
      assert.deepEqual(s.model.mine, mine);
      // A reset is its own form's alone.
      s.send(Message.WasReset({ form: 0 }));
      s.send(read({ width: "narrow" }));
      assert.deepEqual(s.mine, { width: "narrow" });
      s.send(Message.WentBack({ form: 1 }));
      assert.deepEqual(s.mine, { width: "narrow" });
      s.send(Message.WentBack({ form: 0 }));
      assert.deepEqual(s.model.mine, mine);
    },
  ));

test("Undo gives back what stood before the presets tried one after another", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    s.send(Message.PressedPreset({ query: "title=One&tone=loud" }));
    s.send(read({ title: "One", tone: "loud" }));
    s.send(Message.PressedPreset({ query: "title=Two" }));
    s.send(read({ title: "Two", tone: "loud" }));
    // The scene is the other form's, and changing it leaves the way back standing.
    s.send(read({ title: "Two", tone: "loud", width: "narrow" }));
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { title: "Ridge note", width: "narrow" });
  }));

test("pressing the preset that stands does nothing, though the page now starts on it", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    const { mine } = s.model;
    s.send(read({}, { start: { ...START, title: "Ridge note" }, by: "page" }));
    s.send(Message.PressedPreset({ query: "title=Ridge+note" }));
    assert.deepEqual(s.model.mine, mine);
    assert.deepEqual(pending(s, "leaf/RecordAction"), []);
  }));

const press = (button, { entered = false, time = 5000, spoken = {} } = {}) =>
  Message.Submitted({ button, entered, time, spoken });

test("a press sends the choices and not the scene, after what waits to be recorded", () =>
  story(verbs(), (s) => {
    s.send(read({ tone: "loud" }));
    s.send(read({ tone: "loud", width: "narrow" }));
    s.send(press(0, { spoken: { summary: "A loud card." } }));
    assert.deepEqual(record(s).detail, { values: { tone: "loud", width: "narrow" } });
    assert.deepEqual(record(s), {
      verb: "choose",
      detail: {
        values: { title: "Field note", tone: "loud", act: "build" },
        changed: ["tone"],
        says: { act: "Build it", summary: "A loud card." },
      },
      // What Questions then shows as the answer.
      says: "Build it · A loud card. · title: Field note, tone: loud",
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

test("a preset or a reset after a choice was sent is one change, which Undo gives back", () => {
  const sent = { title: "Field note", tone: "loud" };
  const reading = verbs({ tune: { tone: "loud" }, choose: sent });
  // The page starts on a quiet tone, which is the user's again once they sent a loud one.
  story(reading, (s) => {
    s.send(Message.PressedPreset({ query: "tone=quiet&title=Two" }));
    s.send(read({ title: "Two" }));
    assert.equal(s.model.unsent, false);
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { tone: "loud" });
  });
  story(reading, (s) => {
    s.send(read({ tone: "loud", title: "Two" }));
    s.send(Message.WasReset({ form: 0 }));
    s.send(read());
    assert.equal(s.model.unsent, false);
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.mine, { tone: "loud", title: "Two" });
  });
  // What was sent is the page's own again, so going back to it leaves nothing to record.
  story(verbs({ choose: { ...sent, tone: "quiet" } }), (s) => {
    s.send(read({ tone: "loud" }));
    s.send(Message.WentBack({ form: 0 }));
    s.send(read());
    assert.deepEqual(s.mine, {});
    assert.equal(s.model.unsent, false);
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
