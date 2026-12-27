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
      ...(kept && { kept: { mine: kept, logged: state.tune.detail.values ?? {} } }),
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
      assert.deepEqual(s.model.mine, { title: "Ridge note" });
      s.send(Message.Paused());
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);
      log(s, {});
      pause(s);
      // The page shows the edit recorded at once, and takes it back as it is refused.
      log(s, { tune: { title: "Ridge note" } });
      log(s, {});
      assert.deepEqual(s.model.mine, {});
      record(s, "refused");
      assert.equal(s.model.unsent, true);
      assert.deepEqual(s.model.mine, { title: "Ridge note" });
    },
    { title: "Ridge note" },
  ));

test("settings refused over another device's go again over them", () =>
  story(verbs({ tune: { tone: "calm" } }), (s) => {
    s.send(read({ tone: "calm", width: "narrow" }));
    pause(s);
    log(s, { tune: { tone: "calm", width: "narrow" } });
    // Another change, made before the first is answered, holds the first one too.
    s.send(read({ tone: "loud", width: "narrow" }));
    pause(s);
    log(s, { tune: { tone: "loud", width: "narrow" } });
    record(s, "refused");
    assert.equal(s.model.unsent, false);
    log(s, { tune: { tone: "calm", title: "Typed there" } });
    record(s, "refused");
    const all = { tone: "loud", width: "narrow", title: "Typed there" };
    assert.deepEqual(s.model.mine, all);
    pause(s);
    log(s, { tune: all });
    assert.deepEqual(record(s).detail, { values: all });
    assert.equal(s.model.unsent, false);
  }));

// Two devices with a form where a script moves one field as the user sets another.
const splitting = (set) => {
  const start = { a: "4", b: "4", c: "4", lit: "off", note: "" };
  const message = read(set, { start });
  const fields = message.fields.map((field) => ({
    ...field,
    kind: field.name === "note" ? "text" : "number",
  }));
  return Message.Read({ ...message, fields });
};
const told = (s) => pending(s, "leaf/Announce").length;
const twoDevices = (acts, there) => {
  let all;
  let kept;
  story(verbs(), (s) => {
    for (const set of acts) s.send(splitting((all = { ...all, ...set })));
    pause(s);
    log(s, { tune: all });
    log(s, { tune: there });
    record(s, "refused");
    kept = { mine: s.model.mine, said: told(s) };
  });
  return kept;
};

test("an act another device set part of gives way whole, and the user is told", () => {
  // Twelve between three: B took one from C here, and A took one from B there.
  const there = { a: "5", b: "3" };
  const act = { b: "5", c: "3" };
  assert.deepEqual(twoDevices([act], there), { mine: there, said: 1 });
  // What the user set in other acts stands, and an act built on the first goes with it.
  assert.deepEqual(
    twoDevices([act, { lit: "on" }, { c: "2", a: "5" }, { note: "Half a sen" }], there),
    { mine: { ...there, lit: "on", note: "Half a sen" }, said: 1 },
  );
});

test("acts on different fields both stand, and one that holds typed words is kept", () => {
  assert.deepEqual(twoDevices([{ b: "5", c: "3" }], { lit: "on" }), {
    mine: { b: "5", c: "3", lit: "on" },
    said: 0,
  });
  assert.deepEqual(twoDevices([{ note: "Mine", c: "3" }], { note: "Theirs", c: "9" }), {
    mine: { note: "Mine", c: "3" },
    said: 0,
  });
});

test("an act the log has is no longer given up as another device changes its fields", () => {
  // B takes one from C, and the next act is made with that still on its way.
  const first = { b: "5", c: "3" };
  for (const [act, there] of [
    [{ lit: "on" }, { b: "2", c: "6" }],
    [
      { a: "3", b: "6" },
      { b: "5", c: "2" },
    ],
  ])
    story(verbs(), (s) => {
      s.send(splitting(first));
      pause(s);
      log(s, { tune: first });
      s.send(splitting({ ...first, ...act }));
      record(s);
      // What a reload would find.
      let kept;
      s.props((props) => ({ kept } = props) && props);
      log(s, { tune: there });
      const mine = { ...there, ...act };
      assert.deepEqual({ mine: s.model.mine, said: told(s) }, { mine, said: 0 });
      assert.deepEqual(kept.logged, first);
    });
});

test("another device's setting that comes with an admission stands as this one goes on", () =>
  story(verbs(), (s) => {
    s.send(splitting({ lit: "on" }));
    pause(s);
    log(s, { tune: { lit: "on" } });
    s.send(splitting({ lit: "on", a: "3", b: "5" }));
    const tune = { lit: "on", note: "Theirs" };
    s.props((props) => ({ ...props, state: verbs({ tune }) }));
    record(s);
    log(s, { tune });
    assert.deepEqual(s.model.mine, { ...tune, a: "3", b: "5" });
  }));

test("another device's setting stands as this one types before the form shows it", () =>
  story(verbs(), (s) => {
    s.send(splitting({ note: "Hal" }));
    log(s, { tune: { a: "9" } });
    s.send(splitting({ note: "Half" }));
    assert.deepEqual(s.model.mine, { a: "9", note: "Half" });
  }));

test("another device's settings outlast a refusal that comes as this one goes on", () =>
  story(verbs(), (s) => {
    s.send(splitting({ a: "9" }));
    pause(s);
    log(s, { tune: { a: "9" } });
    s.send(splitting({ a: "9", note: "Mine" }));
    log(s, { tune: { a: "5", lit: "on" } });
    // One more has come, which the refusal is the first to read.
    s.props((props) => ({
      ...props,
      state: verbs({ tune: { a: "5", lit: "on", b: "6" } }),
    }));
    record(s, "refused");
    assert.deepEqual(s.model.mine, { a: "9", b: "6", lit: "on", note: "Mine" });
  }));

test("another device's settings that arrive during a send are never given up as this one's", () =>
  story(verbs(), (s) => {
    s.send(splitting({ b: "3", c: "5" }));
    pause(s);
    log(s, { tune: { b: "3", c: "5" } });
    s.send(splitting({ b: "3", c: "5", note: "Mine" }));
    record(s);
    pause(s);
    log(s, { tune: { b: "3", c: "5", note: "Mine" } });
    log(s, { tune: { b: "7", c: "1" } });
    s.send(splitting({ b: "7", c: "1", lit: "on" }));
    log(s, { tune: { b: "6", c: "2" } });
    assert.equal(told(s), 0);
    assert.deepEqual(s.model.mine, { b: "6", c: "2", lit: "on" });
  }));

test("an act that gave way isn't given up again", () =>
  story(verbs(), (s) => {
    s.send(splitting({ b: "5", c: "3" }));
    for (const there of [
      { a: "5", b: "3" },
      { a: "6", b: "2" },
    ]) {
      log(s, { tune: there });
      assert.deepEqual({ mine: s.model.mine, said: told(s) }, { mine: there, said: 1 });
    }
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
      assert.deepEqual(s.model.mine, { title: "Ridge note" });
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
    assert.deepEqual(s.model.mine, { title: "Ridge note", width: "narrow" });
  }));

test("another tab's settings and an undo replace what this one shows, but no unsent edit", () =>
  story(verbs({ tune: { tone: "loud" } }), (s) => {
    log(s, { tune: { tone: "calm" } });
    assert.deepEqual(s.model.mine, { tone: "calm" });
    s.send(read({ tone: "calm", title: "Typing" }));
    log(s, { tune: { tone: "bold", width: "narrow" } });
    assert.deepEqual(s.model.mine, { tone: "bold", width: "narrow", title: "Typing" });
  }));

test("a script's sums stand beside the user's settings, and what it clears comes back", () =>
  story(verbs({ tune: { title: "Ridge note", tone: "loud" } }), (s) => {
    s.send(read({ title: "", tone: "louder" }, { by: "script", over: s.model.mine }));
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

test("the presets tried one after another give back what stood before them all", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    s.send(Message.PressedPreset({ query: "title=One&tone=loud", time: 1000 }));
    s.send(read({ title: "One", tone: "loud" }));
    s.send(Message.PressedPreset({ query: "title=Two", time: 2000 }));
    s.send(read({ title: "Two", tone: "loud" }));
    // The scene is the other form's, and changing it leaves the way back standing.
    s.send(read({ title: "Two", tone: "loud", width: "narrow" }));
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.model.mine, { title: "Ridge note", width: "narrow" });
  }));

const press = (button, { entered = false, time = 5000, spoken = {} } = {}) =>
  Message.Submitted({ button, entered, time, spoken });

test("a press sends the choices and not the scene, after what waits to be recorded", () =>
  story(verbs(), (s) => {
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

test("a preset or a reset after a choice was sent is one change, and gives back what it replaced", () => {
  const sent = { title: "Field note", tone: "loud" };
  const reading = verbs({ tune: { tone: "loud" }, choose: sent });
  // The page starts on a quiet tone, which is the user's again once they sent a loud one.
  story(reading, (s) => {
    const preset = (time) =>
      Message.PressedPreset({ query: "tone=quiet&title=Two", time });
    s.send(preset(1000));
    s.send(read({ title: "Two" }));
    assert.equal(s.model.unsent, false);
    s.send(preset(3000));
    assert.deepEqual(s.model.mine, { tone: "loud" });
  });
  story(reading, (s) => {
    s.send(read({ tone: "loud", title: "Two" }));
    s.send(Message.WasReset({ form: 0 }));
    s.send(read());
    assert.equal(s.model.unsent, false);
    s.send(Message.WentBack({ form: 0 }));
    assert.deepEqual(s.model.mine, { tone: "loud", title: "Two" });
  });
  // What was sent is the page's own again, so going back to it leaves nothing to record.
  story(verbs({ choose: { ...sent, tone: "quiet" } }), (s) => {
    s.send(read({ tone: "loud" }));
    s.send(Message.WentBack({ form: 0 }));
    s.send(read());
    assert.deepEqual(s.model.mine, {});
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
