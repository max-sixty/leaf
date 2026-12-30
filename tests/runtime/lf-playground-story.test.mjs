/* The playground's update, view, subscriptions, and mounted Form behavior:
   1. Pure `Playground` state-machine stories (`storyTest` / `Story.make`): when what the
      user set is recorded, presets, resets, undo, refusal rebasing, multi-device races,
      in-flight `"unrecorded"` undo, and script precedence.
   2. Exhaustive `Story.explore` state-space invariants over working-state, presets,
      reset, submit, refusal, `"unrecorded"` undo, script precedence, and option pictures.
   3. Pure view & timing tests (`playTest` / `HtmlPlay` over `TestClock` + real
      `RecordAction` layers): submit states, `settled`, `readonly`, preset aiming, CSS
      property safety, `withKeys` (`AnswerDigits` / `KeyScopeRows`), 1000ms debounce, and
      `pagehide`/`visibilitychange` flush.
   4. Mounted `<lf-playground>` DOM & revision tests (`mountTree` + `AuthoredTree`):
      form control types, hidden/secret fields, live revisions, withdrawn options, page
      scripts, silent DOM mutations, multi-form scene isolation, and keyboard digits. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { Component, Effect, Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { Kept, RecordAction } from "/runtime/effect-widget.js";
import { CommandDispatch } from "/runtime/records/app-services.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { askKey } from "/runtime/dom/keyboard/key-scopes.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { servedState } from "../served.mjs";
import { playTest, storyTest } from "./effect-test.mjs";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import {
  PlaygroundMessage as Message,
  Playground,
} from "../../packages/playground/widgets/lf-playground.js";

const parseChildren = (html) => {
  const page = document.createElement("template");
  page.innerHTML = html;
  return walkSource(page.content, { declarations: {} });
};

const children = parseChildren(
  `<form><input name="title" value="Field note"><button name="act" value="build">Build it</button><button name="act" value="hold">Hold</button></form>`,
);

const verbs = ({
  tune = null,
  scripted,
  choose = null,
  delivered = false,
  available = true,
} = {}) => ({
  tune: {
    action: tune && { id: "t" },
    detail: tune ? { values: tune, ...(scripted && { scripted }) } : {},
    available,
  },
  choose: {
    action: choose && { id: "c" },
    detail: choose ? { values: choose, changed: [] } : {},
    available,
    delivered,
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
    kinds = {},
    options = {},
    sentNames,
    forms = {},
    disabled = {},
    needs = false,
    buttons = [
      { says: "Build it", value: "build", shut: false },
      { says: "Hold", value: "hold", shut: false },
    ],
  } = {},
) =>
  Message.Read({
    fields: Object.entries(start).map(([name, value]) => ({
      name,
      kind: kinds[name] ?? "text",
      options: options[name] ?? [],
      value: name in set ? set[name] : value,
      start: value,
      answers: name === "tone",
      form: forms[name] ?? (name === "width" ? 1 : 0),
      sent: sentNames ? sentNames.includes(name) : name !== "width",
      disabled: Boolean(disabled[name]),
    })),
    seen,
    by,
    over,
    hand,
    needs,
    buttons,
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

/** @param {any} state @param {(s: any) => void} body @param {any} [kept] @param {any} [extra] */
const story = (state, body, kept, extra = {}) =>
  storyTest(
    Playground,
    {
      state,
      id: "card",
      attrs: { id: "card", label: "Which card?" },
      children,
      ...extra,
      ...(kept && {
        kept:
          "mine" in kept && "logged" in kept
            ? kept
            : {
                mine: byHand(kept),
                logged: byHand(state.tune.detail.values ?? {}),
              },
      }),
    },
    (made) => {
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
        get kept() {
          return made.current.props.kept;
        },
        get pending() {
          return made.pending;
        },
      };
      const initialKept =
        kept && "mine" in kept && "logged" in kept ? valuesIn(kept.mine) : kept;
      if (!extra.skipInitialRead)
        s.send(
          read(
            { ...state.tune.detail.values, ...initialKept },
            { by: "page", ...(extra.readOptions ?? {}) },
          ),
        );
      body(s);
      for (const { command } of [...s.pending])
        s.resolve(
          command,
          command.name === "leaf/RecordAction" ? "admitted" : Component.noop,
        );
    },
  );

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

// The log as it stands with `tune` and `choose` recorded.
const log = (s, recorded) => {
  s.props((current) => ({ ...current, state: verbs(recorded) }));
  s.send(Message.ReadLog());
};

const press = (button, { entered = false, spoken = {} } = {}) =>
  Message.Submitted({ button, entered, spoken });

// ---------- 1. Pure Playground state-machine stories ----------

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

test("a preset sets the fields it names, and a reset its own form's", () =>
  story(
    verbs({ tune: { title: "Ridge note", width: "narrow" }, scripted: ["title"] }),
    (s) => {
      s.send(Message.PressedPreset({ query: "title=Field+note&tone=loud" }));
      assert.deepEqual(s.mine, { width: "narrow", tone: "loud" });
      s.send(read({ width: "narrow", tone: "loud" }));
      s.send(Message.WasReset({ form: 0 }));
      assert.deepEqual(s.mine, { width: "narrow" });
    },
  ));

test("pressing the preset that stands does nothing, though the page now starts on it", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    const { mine } = s.model;
    s.send(read({}, { start: { ...START, title: "Ridge note" }, by: "page" }));
    s.send(Message.PressedPreset({ query: "title=Ridge+note" }));
    assert.deepEqual(s.model.mine, mine);
    assert.deepEqual(pending(s, "leaf/RecordAction"), []);
  }));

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
  }));

test("a preset or a reset after a choice was sent is one change", () => {
  const reading = verbs({
    tune: { tone: "loud" },
    choose: { title: "Field note", tone: "loud" },
  });
  // The page starts on a quiet tone, which is the user's again once they sent a loud one.
  story(reading, (s) => {
    s.send(Message.PressedPreset({ query: "tone=quiet&title=Two" }));
    s.send(read({ title: "Two" }));
    assert.equal(s.model.unsent, false);
  });
  story(reading, (s) => {
    s.send(read({ tone: "loud", title: "Two" }));
    s.send(Message.WasReset({ form: 0 }));
    s.send(read());
    assert.equal(s.model.unsent, false);
  });
});

test("a second click of a reset leaves Undo nothing more to take back", () =>
  story(verbs({ tune: { tone: "loud" } }), (s) => {
    s.send(Message.WasReset({ form: 0 }));
    assert.deepEqual(record(s).detail, { values: {} });
    s.send(read());
    s.send(Message.WasReset({ form: 0 }));
    assert.deepEqual(pending(s, "leaf/RecordAction"), []);
  }));

test("the answer that stands, pressed or entered again, stays", () =>
  story(verbs({ choose: { title: "Field note", tone: "quiet", act: "hold" } }), (s) => {
    s.send(press(1, { entered: true }));
    s.send(press(1));
    assert.deepEqual([...s.pending], []);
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

const SHED_START = { lit: false, wide: false, note: "" };
const shedRead = (set = {}, opts = {}) =>
  read(set, {
    start: SHED_START,
    kinds: { lit: "box", wide: "box", note: "text" },
    sentNames: ["lit", "wide", "note"],
    forms: { lit: 0, wide: 0, note: 0 },
    buttons: [{ says: "Build it", value: "", shut: false }],
    ...opts,
  });
const shedChildren = parseChildren(
  `<form><input type="checkbox" name="lit"><input type="checkbox" name="wide"><input name="note"><button>Build it</button></form>`,
);

test("late settings rebase over another device's words across reload, undo, and untick permutations", () => {
  for (const mode of [
    "direct",
    "after reload",
    "wide taken back",
    "wide unticked",
    "wide unticked and restored",
  ]) {
    const startState = verbs({ tune: { note: "Side" } });
    const want = {
      lit: true,
      ...(mode !== "wide taken back" && mode !== "wide unticked" && { wide: true }),
      note: "Side door",
    };
    let savedKept = null;
    story(
      startState,
      (s) => {
        s.send(shedRead({ note: "Side", lit: true }, { hand: "lit" }));
        pause(s);
        log(s, { tune: { note: "Side", lit: true } });
        s.send(shedRead({ note: "Side", lit: true, wide: true }, { hand: "wide" }));
        pause(s);
        log(s, { tune: { note: "Side", lit: true, wide: true } });
        if (mode === "after reload") {
          savedKept = s.kept;
          return;
        }
        if (mode === "wide unticked" || mode === "wide unticked and restored") {
          s.send(shedRead({ note: "Side", lit: true }, { hand: "wide" }));
          pause(s);
          log(s, { tune: { note: "Side", lit: true } });
        }
        if (mode === "wide taken back") {
          // Local undo takes back the second in-flight action before the server answers.
          log(s, { tune: { note: "Side", lit: true } });
          const actions = pending(s, "leaf/RecordAction");
          s.resolve(actions[1], "unrecorded");
          log(s, { tune: { note: "Side door" } });
          record(s, "refused");
        } else if (mode === "wide unticked and restored") {
          // Both initial edits fail against the other device; the untick was taken back
          // locally (`unrecorded`), so `{ lit: true, wide: true }` stands over `Side door`.
          const actions = pending(s, "leaf/RecordAction");
          assert.equal(actions.length, 3);
          log(s, { tune: { note: "Side door" } });
          record(s, "refused");
          record(s, "refused");
          record(s, "unrecorded");
        } else {
          // Server rejects all in-flight edits because the other device wrote `Side door`.
          log(s, { tune: { note: "Side door" } });
          while (pending(s, "leaf/RecordAction").length) record(s, "refused");
        }
        assert.deepEqual(s.mine, want, mode);
        pause(s);
        assert.deepEqual(record(s).detail, { values: want }, mode);
      },
      undefined,
      {
        children: shedChildren,
        readOptions: {
          start: SHED_START,
          kinds: { lit: "box", wide: "box", note: "text" },
          sentNames: ["lit", "wide", "note"],
          forms: { lit: 0, wide: 0, note: 0 },
        },
      },
    );
    if (mode === "after reload") {
      story(
        verbs({ tune: { note: "Side door" } }),
        (s) => {
          s.send(Message.ReadLog());
          assert.deepEqual(s.mine, want, "after reload rebase");
          pause(s);
          assert.deepEqual(record(s).detail, { values: want }, "after reload send");
        },
        savedKept,
        {
          children: shedChildren,
          readOptions: {
            start: SHED_START,
            kinds: { lit: "box", wide: "box", note: "text" },
            sentNames: ["lit", "wide", "note"],
            forms: { lit: 0, wide: 0, note: 0 },
          },
        },
      );
    }
  }
});

test("offline edits stand over another device's change to the same field and undo back to theirs", () => {
  const cases = [
    {
      name: "words typed in it",
      other: { note: "Al" },
      acts: [{ note: "Bo" }],
      want: { note: "Bo" },
    },
    {
      name: "it emptied",
      other: {},
      acts: [{ note: "Bo" }],
      want: { note: "Bo" },
    },
    {
      name: "one tick of two",
      other: { note: "Side", lit: true },
      acts: [
        { note: "Side", lit: true },
        { note: "Side", lit: true, wide: true },
      ],
      want: { note: "Side", lit: true, wide: true },
    },
    {
      name: "two changes taken back",
      other: { note: "Al" },
      acts: [
        { note: "Side", lit: true },
        { note: "Side" },
        { note: "Side", wide: true },
      ],
      undoLast: 2,
      want: { note: "Al", lit: true },
    },
  ];
  for (const { name, other, acts, undoLast = 0, want } of cases) {
    story(
      verbs({ tune: { note: "Side" } }),
      (s) => {
        for (const next of acts) {
          s.send(shedRead(next));
          pause(s);
          log(s, { tune: next });
        }
        // Undo the last `undoLast` queued actions locally (`unrecorded`).
        for (let i = 0; i < undoLast; i++) {
          const actions = pending(s, "leaf/RecordAction");
          const prev = acts[acts.length - 2 - i] ?? { note: "Side" };
          log(s, { tune: prev });
          s.resolve(actions.at(-1), "unrecorded");
        }
        log(s, { tune: other });
        while (pending(s, "leaf/RecordAction").length) record(s, "refused");
        assert.deepEqual(s.mine, want, name);
        pause(s);
        log(s, { tune: want });
        assert.deepEqual(record(s).detail, { values: want }, name);
        // Undoing the phone's rebased change restores the other device's values.
        log(s, { tune: other });
        assert.deepEqual(s.mine, other, `${name}: undo`);
      },
      undefined,
      {
        children: shedChildren,
        readOptions: {
          start: SHED_START,
          kinds: { lit: "box", wide: "box", note: "text" },
          sentNames: ["lit", "wide", "note"],
          forms: { lit: 0, wide: 0, note: 0 },
        },
      },
    );
  }
});

test("an in-flight change taken back before the server answers stays undone across all conflict and reload combinations", () => {
  for (const [field, theirs] of [
    ["same field", { note: "Bo" }],
    ["another field", { note: "Side", lit: true }],
  ])
    for (const later of [false, true])
      for (const reloads of [false, true]) {
        const want = { ...theirs, ...(later && { note: "Al" }) };
        let savedKept = null;
        story(
          verbs({ tune: { note: "Side" } }),
          (s) => {
            s.send(shedRead({ note: "Al" }, { hand: "note" }));
            pause(s);
            log(s, { tune: { note: "Al" } });
            if (later) {
              s.send(shedRead({ note: "Al", wide: true }, { hand: "wide" }));
              pause(s);
              log(s, { tune: { note: "Al", wide: true } });
            }
            // Other device's change arrives before the local undo.
            log(s, { tune: later ? { ...theirs, note: "Al" } : theirs });
            // User undoes the latest in-flight change (`unrecorded`).
            const actions = pending(s, "leaf/RecordAction");
            s.resolve(actions.at(-1), "unrecorded");
            if (reloads) {
              savedKept = s.kept;
              return;
            }
            log(s, { tune: theirs });
            while (pending(s, "leaf/RecordAction").length) record(s, "refused");
            assert.deepEqual(s.mine, want, `${field}, later=${later}, stays`);
            if (later) {
              pause(s);
              log(s, { tune: want });
              assert.deepEqual(record(s).detail, { values: want });
            } else {
              assert.equal(s.model.unsent, false);
              assert.deepEqual(pending(s, "leaf/RecordAction"), []);
            }
            // Form DOM reflects `want`, then a later edit records only what stands.
            s.send(shedRead(want, { by: "script" }));
            s.send(shedRead({ ...want, wide: true }, { hand: "wide" }));
            pause(s);
            assert.deepEqual(record(s).detail, { values: { ...want, wide: true } });
          },
          undefined,
          {
            children: shedChildren,
            readOptions: {
              start: SHED_START,
              kinds: { lit: "box", wide: "box", note: "text" },
              sentNames: ["lit", "wide", "note"],
              forms: { lit: 0, wide: 0, note: 0 },
            },
          },
        );
        if (reloads) {
          story(
            verbs({ tune: theirs }),
            (s) => {
              if (later) {
                s.send(Message.ReadLog());
                assert.deepEqual(s.mine, want, `${field}, later=true, reloads`);
                pause(s);
                log(s, { tune: want });
                assert.deepEqual(record(s).detail, { values: want });
              } else {
                assert.deepEqual(s.mine, theirs, `${field}, later=false, reloads`);
                assert.equal(s.model.unsent, false);
              }
              s.send(shedRead({ ...want, wide: true }, { hand: "wide" }));
              pause(s);
              assert.deepEqual(record(s).detail, { values: { ...want, wide: true } });
            },
            savedKept?.mine ? savedKept : undefined,
            {
              children: shedChildren,
              readOptions: {
                start: SHED_START,
                kinds: { lit: "box", wide: "box", note: "text" },
                sentNames: ["lit", "wide", "note"],
                forms: { lit: 0, wide: 0, note: 0 },
              },
            },
          );
        }
      }
});

test("a preset undone before the server has it stays undone across reload before or after answer", () => {
  for (const reloads of ["before", "after"]) {
    let savedKept = null;
    story(verbs(), (s) => {
      s.send(Message.PressedPreset({ query: "title=Side+door" }));
      assert.deepEqual(s.mine, { title: "Side door" });
      // Local undo takes back the preset (`unrecorded`) and clears Kept.
      log(s, {});
      if (reloads === "after") {
        record(s, "unrecorded");
        assert.equal(s.kept?.mine, undefined);
      } else {
        record(s, "unrecorded");
      }
      savedKept = s.kept;
    });
    story(
      verbs(),
      (s) => {
        assert.deepEqual(s.mine, {}, reloads);
        assert.equal(s.model.unsent, false);
        s.send(read({ title: "Back gate" }));
        pause(s);
        assert.deepEqual(record(s).detail, { values: { title: "Back gate" } });
      },
      savedKept?.mine ? savedKept : undefined,
    );
  }
});

test("a change whose undo is refused stands, alone or after an earlier change", () => {
  for (const earlier of [false, true]) {
    story(
      verbs(),
      (s) => {
        if (earlier) {
          s.send(shedRead({ note: "Al" }, { hand: "note" }));
          pause(s);
          log(s, { tune: { note: "Al" } });
        }
        const withWide = { ...(earlier && { note: "Al" }), wide: true };
        s.send(shedRead(withWide, { hand: "wide" }));
        pause(s);
        log(s, { tune: withWide });
        // Optimistic undo shows wide unticked, then server admits the edits and refuses undo.
        log(s, { tune: earlier ? { note: "Al" } : {} });
        if (earlier) record(s, "admitted");
        record(s, "admitted");
        // Refused undo brings the standing log back.
        log(s, { tune: withWide });
        assert.deepEqual(s.mine, withWide);
        assert.equal(s.model.unsent, false);
        // Subsequent edit keeps `wide: true`.
        s.send(shedRead({ note: "Bo", wide: true }, { hand: "note" }));
        pause(s);
        assert.deepEqual(record(s).detail, { values: { note: "Bo", wide: true } });
      },
      undefined,
      {
        children: shedChildren,
        readOptions: {
          start: SHED_START,
          kinds: { lit: "box", wide: "box", note: "text" },
          sentNames: ["lit", "wide", "note"],
          forms: { lit: 0, wide: 0, note: 0 },
        },
      },
    );
  }
});

test("reloading with the first change admitted and the second in flight keeps both", () => {
  let savedKept = null;
  story(
    verbs(),
    (s) => {
      s.send(shedRead({ note: "Al" }, { hand: "note" }));
      pause(s);
      log(s, { tune: { note: "Al" } });
      s.send(shedRead({ note: "Al", wide: true }, { hand: "wide" }));
      pause(s);
      log(s, { tune: { note: "Al", wide: true } });
      // First change is admitted while the second is still in flight; Kept updates logged.
      record(s, "admitted");
      assert.deepEqual(valuesIn(s.kept.mine), { note: "Al", wide: true });
      assert.deepEqual(valuesIn(s.kept.logged), { note: "Al" });
      savedKept = s.kept;
    },
    undefined,
    {
      children: shedChildren,
      readOptions: {
        start: SHED_START,
        kinds: { lit: "box", wide: "box", note: "text" },
        sentNames: ["lit", "wide", "note"],
        forms: { lit: 0, wide: 0, note: 0 },
      },
    },
  );
  story(
    verbs({ tune: { note: "Al" } }),
    (s) => {
      assert.deepEqual(s.mine, { note: "Al", wide: true });
      s.send(Message.Paused());
      assert.deepEqual(record(s).detail, { values: { note: "Al", wide: true } });
    },
    savedKept,
    {
      children: shedChildren,
      readOptions: {
        start: SHED_START,
        kinds: { lit: "box", wide: "box", note: "text" },
        sentNames: ["lit", "wide", "note"],
        forms: { lit: 0, wide: 0, note: 0 },
      },
    },
  );
});

test("an untick stands though the server refuses it after taking the tick", () =>
  story(
    verbs({ tune: { note: "Side" } }),
    (s) => {
      // Tick Lit, then tick Wide, then admit Lit, then untick Lit while other device sets Note: Bo.
      s.send(shedRead({ note: "Side", lit: true }, { hand: "lit" }));
      pause(s);
      log(s, { tune: { note: "Side", lit: true } });
      s.send(shedRead({ note: "Side", lit: true, wide: true }, { hand: "wide" }));
      pause(s);
      log(s, { tune: { note: "Side", lit: true, wide: true } });
      record(s, "admitted");
      s.send(shedRead({ note: "Side", wide: true }, { hand: "lit" }));
      pause(s);
      log(s, { tune: { note: "Side", wide: true } });
      // Other device sets Note: Bo; Wide and untick are refused.
      log(s, { tune: { note: "Bo", lit: true } });
      record(s, "refused");
      record(s, "refused");
      assert.deepEqual(s.mine, { note: "Bo", wide: true });
      pause(s);
      assert.deepEqual(record(s).detail, { values: { note: "Bo", wide: true } });
    },
    undefined,
    {
      children: shedChildren,
      readOptions: {
        start: SHED_START,
        kinds: { lit: "box", wide: "box", note: "text" },
        sentNames: ["lit", "wide", "note"],
        forms: { lit: 0, wide: 0, note: 0 },
      },
    },
  ));

test("another device's change to a setting whose undo was refused stands", () =>
  story(
    verbs({ tune: { note: "Side" } }),
    (s) => {
      s.send(shedRead({ note: "Side", wide: true }, { hand: "wide" }));
      pause(s);
      log(s, { tune: { note: "Side", wide: true } });
      // Optimistic undo, tick admitted, undo refused -> log holds { note: "Side", wide: true }.
      log(s, { tune: { note: "Side" } });
      record(s, "admitted");
      log(s, { tune: { note: "Side", wide: true } });
      assert.deepEqual(valuesIn(s.model.logged), { note: "Side", wide: true });
      // Local edits Note: Al while other device unticks Wide -> refusal drops Wide!
      s.send(shedRead({ note: "Al", wide: true }, { hand: "note" }));
      pause(s);
      log(s, { tune: { note: "Side" } });
      record(s, "refused");
      assert.deepEqual(s.mine, { note: "Al" });
      pause(s);
      assert.deepEqual(record(s).detail, { values: { note: "Al" } });
    },
    undefined,
    {
      children: shedChildren,
      readOptions: {
        start: SHED_START,
        kinds: { lit: "box", wide: "box", note: "text" },
        sentNames: ["lit", "wide", "note"],
        forms: { lit: 0, wide: 0, note: 0 },
      },
    },
  ));

test("explorer sync, label-less says, sequential undo, and preset flushing", () => {
  // Label-less explorer says "Changed your choice" and steps back one change per undo.
  story(
    verbs(),
    (s) => {
      s.send(read({ title: "One" }));
      pause(s);
      assert.equal(record(s).says, "Changed your choice");
      log(s, { tune: { title: "One" } });
      s.send(read({ title: "One", tone: "loud" }, { hand: "tone" }));
      pause(s);
      record(s);
      log(s, { tune: { title: "One", tone: "loud" } });
      // Another device adds width while preserving existing fields.
      log(s, { tune: { title: "One", tone: "loud", width: "narrow" } });
      assert.deepEqual(s.mine, { title: "One", tone: "loud", width: "narrow" });
      // Undo steps back one change at a time.
      log(s, { tune: { title: "One", tone: "loud" } });
      assert.deepEqual(s.mine, { title: "One", tone: "loud" });
      log(s, { tune: { title: "One" } });
      assert.deepEqual(s.mine, { title: "One" });
    },
    undefined,
    { attrs: { id: "card", settled: "" } },
  );

  // Unsent typed edit is flushed as its own action before a preset, so Undo restores it;
  // pressing the standing preset again records nothing.
  story(verbs(), (s) => {
    s.send(read({ title: "Typed five" }));
    s.send(Message.PressedPreset({ query: "title=Late" }));
    assert.deepEqual(record(s).detail, { values: { title: "Typed five" } });
    assert.deepEqual(record(s).detail, { values: { title: "Late" } });
    s.send(read({ title: "Late" }));
    s.send(Message.PressedPreset({ query: "title=Late" }));
    assert.deepEqual(pending(s, "leaf/RecordAction"), []);
  });
});

test("a choice names the fields that differ from the page and handles retired, added, and removed fields", () => {
  const menuStart = { soup: true, squid: true, tart: false, cheese: null, covers: "" };
  const menuRead = (set = {}, start = menuStart) =>
    read(set, {
      start,
      kinds: { soup: "box", squid: "box", tart: "box", cheese: "one", covers: "text" },
      options: { cheese: ["keep", "drop"] },
      sentNames: Object.keys(start),
      forms: Object.fromEntries(Object.keys(start).map((k) => [k, 0])),
      buttons: [{ says: "Send my menu", value: "", shut: false }],
    });
  const menuChildren = parseChildren(
    `<form><input type="checkbox" name="soup" checked><input type="checkbox" name="squid" checked><input type="checkbox" name="tart"><input type="radio" name="cheese" value="keep"><input type="radio" name="cheese" value="drop"><input name="covers"><button>Send my menu</button></form>`,
  );
  story(
    verbs(),
    (s) => {
      s.send(menuRead({}, menuStart));
      s.send(press(0));
      const untouched = record(s).detail;
      assert.deepEqual(untouched.changed, []);
      assert.equal(untouched.values.cheese, null);
      log(s, { choose: untouched.values });

      s.send(menuRead({ soup: false }));
      s.send(press(0));
      record(s); // flush tune
      const noSoup = record(s).detail;
      assert.deepEqual(noSoup.changed, ["soup"]);
      log(s, { tune: { soup: false }, choose: noSoup.values });

      s.send(menuRead({ soup: false, tart: true }));
      s.send(press(0));
      record(s);
      const withTart = record(s).detail;
      assert.deepEqual(withTart.changed, ["soup", "tart"]);
      log(s, { tune: { soup: false, tart: true }, choose: withTart.values });

      // Preset restores soup=true (back to start), leaving only tart in changed.
      s.send(Message.PressedPreset({ query: "soup=true" }));
      record(s);
      s.send(menuRead({ tart: true }));
      s.send(press(0));
      const onlyTart = record(s).detail;
      assert.deepEqual(onlyTart.changed, ["tart"]);
      log(s, { tune: { tart: true }, choose: onlyTart.values });

      // Revision adopts tart=true as page start -> only newly picked cheese is changed.
      const revisedStart = { ...menuStart, tart: true };
      s.send(menuRead({ tart: true, cheese: "keep" }, revisedStart));
      s.send(press(0));
      record(s);
      assert.deepEqual(record(s).detail.changed, ["cheese"]);
    },
    undefined,
    { children: menuChildren, skipInitialRead: true },
  );

  // Retired field in tune log is excluded from choose; added field re-enables choose;
  // removed field keeps choose satisfied so duplicate press sends nothing.
  const twoStart = { lid: true, cup: true };
  const threeStart = { lid: true, cup: true, reminders: true };
  const twoWithoutCup = { lid: true, reminders: true };
  const partsChildren = parseChildren(
    `<form><input type="checkbox" name="lid" checked><input type="checkbox" name="cup" checked><button>Save</button></form>`,
  );
  story(
    verbs({ tune: { lid: true, cup: true, retired: "kept" } }),
    (s) => {
      s.send(
        read(
          {},
          {
            start: twoStart,
            by: "page",
            kinds: { lid: "box", cup: "box" },
            sentNames: ["lid", "cup"],
            forms: { lid: 0, cup: 0 },
            buttons: [{ says: "Save", value: "", shut: false }],
          },
        ),
      );
      s.send(press(0));
      const first = record(s).detail;
      assert.deepEqual(first.values, twoStart);
      log(s, { tune: { lid: true, cup: true, retired: "kept" }, choose: twoStart });
      // Duplicate press while matching sends nothing.
      s.send(press(0));
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);

      // Revision adds `reminders` -> form no longer matches submitted, press sends all 3.
      s.send(
        read(
          {},
          {
            start: threeStart,
            by: "page",
            kinds: { lid: "box", cup: "box", reminders: "box" },
            sentNames: ["lid", "cup", "reminders"],
            forms: { lid: 0, cup: 0, reminders: 0 },
            buttons: [{ says: "Save", value: "", shut: false }],
          },
        ),
      );
      s.send(press(0));
      const allThree = record(s).detail;
      assert.deepEqual(allThree.values, threeStart);
      log(s, { choose: threeStart });

      // Revision removes `cup` -> still matches submitted, press sends nothing.
      s.send(
        read(
          {},
          {
            start: twoWithoutCup,
            by: "page",
            kinds: { lid: "box", reminders: "box" },
            sentNames: ["lid", "reminders"],
            forms: { lid: 0, reminders: 0 },
            buttons: [{ says: "Save", value: "", shut: false }],
          },
        ),
      );
      s.send(press(0));
      assert.deepEqual(pending(s, "leaf/RecordAction"), []);
    },
    undefined,
    { children: partsChildren, skipInitialRead: true },
  );
});

test("LeftAlone restores a slider's prior setting when a touch scroll cancels the drag", () =>
  story(verbs({ tune: { title: "Before" } }), (s) => {
    s.send(read({ title: "Dragged" }));
    assert.deepEqual(s.mine, { title: "Dragged" });
    s.send(Message.LeftAlone({ name: "title", had: byHand({ title: "Before" }) }));
    assert.deepEqual(s.mine, { title: "Before" });
    s.send(Message.LeftAlone({ name: "title", had: {} }));
    assert.deepEqual(s.mine, {});
  }));

// ---------- 2. Exhaustive Story.explore state-space invariants ----------

test("Story.explore: working-state, preset, reset, submit, refusal, undo, and script-precedence invariants", () => {
  // Omit `id` so `Kept.set` doesn't multiply every state by 4× no-op settlements;
  // `Kept` persistence across reload is verified directly in the stories above.
  const exploreProps = {
    state: verbs(),
    attrs: { label: "Which card?" },
    children,
  };
  const PauseCmd = { name: "PlaygroundPause" };
  const readBase = read({}, { by: "page", seen: 1 });
  const readTitle = read({ title: "Ridge note" }, { seen: 2, hand: "title" });
  const readScene = read(
    { title: "Ridge note", width: "narrow" },
    { seen: 3, hand: "width" },
  );
  const readScript = (model) =>
    read(
      { title: "Script override", tone: "loud" },
      { by: "script", seen: 4, over: model.mine },
    );
  const explored = Story.explore(Playground, exploreProps, {
    messages: (model) => [
      ...(model.fields.length === 0 ? [readBase] : []),
      readTitle,
      readScene,
      readScript(model),
      Message.PressedPreset({ query: "title=Field+note&tone=loud" }),
      Message.WasReset({ form: 0 }),
      press(0),
      Message.ReadLog(),
      Message.LeftAlone({ name: "title", had: {} }),
    ],
    commands: [
      [PauseCmd, { success: () => [Message.Paused()] }],
      [RecordAction, { success: () => ["admitted", "refused", "unrecorded"] }],
    ],
    transition: ({ before, message, after }) => {
      // A script update never overwrites a field the user set by hand.
      if (message._tag === "Read" && message.by === "script") {
        for (const [name, setting] of Object.entries(before.mine)) {
          if (!setting.scripted) {
            assert.deepEqual(
              after.mine[name],
              setting,
              `script overwrote hand-set field ${name}`,
            );
          }
        }
      }
      // Resetting form 0 never drops a field belonging to scene form 1 (`width`).
      if (message._tag === "WasReset" && message.form === 0 && "width" in before.mine) {
        assert.deepEqual(
          after.mine.width,
          before.mine.width,
          "reset of form 0 dropped scene form 1 field",
        );
      }
    },
    invariant: ({ model, pending: waiting }) => {
      // Once all in-flight actions settle, no refused settings stay stranded in `owed`.
      if (model.sent.length === 0) {
        assert.equal(model.owed, null, "owed must settle once sent queue empties");
      }
      // `choose` actions never leak non-sent scene fields (`width`).
      for (const { command } of waiting) {
        if (command.name === RecordAction.key && command.args.verb === "choose") {
          assert.equal(
            "width" in command.args.detail.values,
            false,
            "choose action leaked scene field width",
          );
        }
      }
    },
    depth: 4,
    states: 15_000,
  });
  assert.ok(explored.states > 100, `explored ${explored.states} playground states`);
});

test("Story.explore: option pictures, PutAway suppression, and preset clearing invariants", () => {
  const picProps = {
    state: verbs(),
    id: "card",
    attrs: { id: "card", controls: "top" },
    children,
  };
  const PauseCmd = { name: "PlaygroundPause" };
  const KeptCmd = Kept.set({ id: "card", name: "mine" }, undefined);
  const tipA1 = { setting: "set-a", option: "opt-1", turn: 2 };
  const tipA2 = { setting: "set-a", option: "opt-2", turn: 3 };
  const tipB1 = { setting: "set-b", option: "opt-3", turn: 5 };
  const explored = Story.explore(Playground, picProps, {
    messages: [
      Message.AimedOption({ tip: tipA1 }),
      Message.AimedOption({ tip: tipA2 }),
      Message.AimedOption({ tip: tipB1 }),
      Message.AimedOption({ tip: null }),
      Message.Pictured({ state: "shown" }),
      Message.Pictured({ state: "empty" }),
      Message.Pictured({ state: "same" }),
      Message.PutAway({ below: 4 }),
      Message.PutAway({ below: 10 }),
      Message.PressedPreset({ query: "title=Other" }),
    ],
    commands: [
      [PauseCmd, { success: () => [Message.Paused()] }],
      [KeptCmd, { success: () => [Component.noop] }],
      [RecordAction, { success: () => ["admitted"] }],
    ],
    transition: ({ before, message, after }) => {
      if (message._tag === "AimedOption" && message.tip !== null) {
        if (before.away === message.tip.setting) {
          assert.equal(
            after.tip,
            before.tip,
            "PutAway suppresses re-aim on same setting",
          );
        } else if (message.tip.setting === before.tip?.setting) {
          const expected =
            before.pictured === "shown" || before.pictured === "same"
              ? before.pictured
              : null;
          assert.equal(
            after.pictured,
            expected,
            "same-setting move keeps shown/same and resets empty",
          );
        } else {
          assert.equal(after.away, null, "aiming elsewhere clears PutAway suppression");
          assert.equal(after.pictured, null, "new setting resets pictured");
        }
      }
      if (message._tag === "PutAway" && before.tip && before.tip.turn < message.below) {
        assert.equal(after.tip, null);
        assert.equal(after.away, before.tip.setting);
      }
    },
    invariant: ({ model }) => {
      // A setting cannot be both actively aimed (`tip`) and put away (`away`).
      if (model.tip !== null) {
        assert.notEqual(model.away, model.tip.setting);
      }
    },
    depth: 5,
    states: 10_000,
  });
  assert.equal(
    explored.closed,
    true,
    `explored ${explored.states} picture states to closure`,
  );
  assert.ok(explored.states >= 20, `explored ${explored.states} picture states`);
});

// ---------- 3. HtmlPlay view, TestClock debounce, and subscriptions ----------

test("HtmlPlay drives 1000ms pause debounce, pagehide/visibilitychange flush, and refusal retry on TestClock", () => {
  const recorded = [];
  let holdNext = false;
  /** @type {((delivery: "admitted" | "refused" | "unrecorded") => void) | null} */
  let releaseHeld = null;
  const layer = RecordAction.toLayer((args) => {
    recorded.push(args);
    if (!holdNext) return Effect.succeed("admitted");
    holdNext = false;
    return Effect.callback((resume) => {
      releaseHeld = (delivery) => resume(Effect.succeed(delivery));
    });
  });
  return playTest(
    Playground,
    {
      state: verbs(),
      id: "card",
      attrs: { id: "card", label: "Which card?" },
      children,
    },
    (play) =>
      Effect.gen(function* () {
        play.root.send(read({}, { by: "page", seen: 1 }));
        yield* TestHost.settle;

        // Debounce waits the full 1000ms and restarts on a newer edit.
        play.root.send(read({ title: "First" }, { seen: 2 }));
        yield* TestHost.settle;
        yield* TestClock.adjust("600 millis");
        yield* TestHost.settle;
        assert.equal(recorded.length, 0);

        play.root.send(read({ title: "Second" }, { seen: 3 }));
        yield* TestHost.settle;
        yield* TestClock.adjust("600 millis");
        yield* TestHost.settle;
        assert.equal(recorded.length, 0);

        yield* TestClock.adjust("400 millis");
        yield* TestHost.settle;
        assert.equal(recorded.length, 1);
        assert.deepEqual(recorded[0].detail, { values: { title: "Second" } });

        // `pagehide` flushes an unsent edit immediately without waiting 1000ms.
        play.root.send(read({ title: "Leaving" }, { seen: 4 }));
        yield* TestHost.settle;
        window.dispatchEvent(new Event("pagehide"));
        yield* TestHost.settle;
        assert.equal(recorded.length, 2);
        assert.deepEqual(recorded[1].detail, { values: { title: "Leaving" } });

        // `visibilitychange` to `hidden` also flushes immediately.
        play.root.send(read({ title: "Hidden" }, { seen: 5 }));
        yield* TestHost.settle;
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
        yield* TestHost.settle;
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "visible",
        });
        assert.equal(recorded.length, 3);
        assert.deepEqual(recorded[2].detail, { values: { title: "Hidden" } });

        // Refusal over another device's change arriving while the edit is in flight
        // rebases over it and retries after 1000ms.
        holdNext = true;
        play.root.send(read({ title: "Mine" }, { seen: 6 }));
        yield* TestHost.settle;
        yield* TestClock.adjust("1000 millis");
        yield* TestHost.settle;
        assert.equal(recorded.length, 4);
        assert.ok(releaseHeld, "edit is in flight");
        play.root.setProps({
          state: verbs({ tune: { tone: "bold" } }),
          id: "card",
          attrs: { id: "card", label: "Which card?" },
          children,
        });
        yield* TestHost.settle;
        const finish = releaseHeld;
        releaseHeld = null;
        finish("refused");
        yield* TestHost.settle;
        yield* TestClock.adjust("1000 millis");
        yield* TestHost.settle;
        assert.equal(recorded.length, 5);
        assert.deepEqual(recorded[4].detail, {
          values: { tone: "bold", title: "Mine" },
        });
      }),
    { layer },
  );
});

test("HtmlPlay view reflects submit state, delivered/changed titles, settled, readonly, preset aiming, and safe CSS properties", () => {
  const layer = RecordAction.toLayer(() => Effect.succeed("admitted"));
  const viewChildren = parseChildren(`<form>
    <button id="preset-loud" commandfor="card" command="--set" value="tone=bold&amp;title=Loud">Loud</button>
    <label><input type="radio" name="tone" value="quiet" checked> Quiet</label>
    <label><input type="radio" name="tone" value="bold"> Bold</label>
    <label><input name="title" value="Field note"></label>
    <select name="stream"><option value="checkout">Checkout</option><option value="audit; display: none">Audit</option></select>
    <button name="act" value="build">Build it</button>
    <button name="act" value="hold">Hold</button>
  </form>`);
  const viewStart = {
    tone: "quiet",
    title: "Field note",
    stream: "checkout",
  };
  const viewRead = (set = {}, extra = {}) =>
    read(set, {
      start: viewStart,
      kinds: { tone: "one", title: "text", stream: "one" },
      options: {
        tone: ["quiet", "bold"],
        stream: ["checkout", "audit; display: none"],
      },
      sentNames: ["tone", "title", "stream"],
      forms: { tone: 0, title: 0, stream: 0 },
      ...extra,
    });
  return playTest(
    Playground,
    {
      state: verbs(),
      id: "card",
      attrs: { id: "card", label: "Which card?" },
      children: viewChildren,
    },
    (play) =>
      Effect.gen(function* () {
        const build = Locator.attr("value", "build");
        const hold = Locator.attr("value", "hold");
        const preset = Locator.attr("id", "preset-loud");
        const boldRadio = Locator.attr("value", "bold");
        const titleInput = Locator.attr("name", "title");

        play.root.send(viewRead({ stream: "audit; display: none" }, { by: "page" }));
        yield* TestHost.settle;

        // Unsafe CSS value still sets data attribute, never leaks into inline CSS property.
        const root = Locator.attr(
          "data-lf-playground-field-stream",
          "audit; display: none",
        );
        yield* play.expect(root).toHaveCount(1);
        yield* play.expect(root).toHaveStyle({ "--lf-playground-field-stream": false });

        // Hovering preset marks only the controls it would change (`bold` radio and `title`).
        yield* play.fire(preset, "pointerenter", { pointerType: "touch" });
        yield* play.expectIgnored();
        yield* play
          .expect(boldRadio)
          .toHaveAttribute("data-lf-playground-aimed", false);
        yield* play.fire(preset, "pointerenter", { pointerType: "mouse" });
        yield* play.expect(boldRadio).toHaveAttribute("data-lf-playground-aimed", "");
        yield* play.expect(titleInput).toHaveAttribute("data-lf-playground-aimed", "");
        yield* play.fire(preset, "pointerleave", {});
        yield* play
          .expect(boldRadio)
          .toHaveAttribute("data-lf-playground-aimed", false);
        yield* play.focus(preset);
        yield* play.expect(boldRadio).toHaveAttribute("data-lf-playground-aimed", "");
        yield* play.blur(preset);
        yield* play
          .expect(boldRadio)
          .toHaveAttribute("data-lf-playground-aimed", false);

        // Chosen -> delivered -> edited -> settled view transitions.
        const chosen = {
          tone: "quiet",
          title: "Field note",
          stream: "audit; display: none",
          act: "build",
        };
        play.root.setProps({
          state: verbs({ choose: chosen, delivered: false }),
          id: "card",
          attrs: { id: "card", label: "Which card?" },
          children: viewChildren,
        });
        yield* TestHost.settle;
        yield* play.expect(build).toHaveAttributes({
          "data-lf-playground-submit": "chosen",
          "aria-pressed": "true",
          title: /^Sent to /,
          "data-lf-playground-delivered": false,
        });
        yield* play.expect(hold).toHaveAttribute("aria-pressed", "false");

        play.root.setProps({
          state: verbs({ choose: chosen, delivered: true }),
          id: "card",
          attrs: { id: "card", label: "Which card?" },
          children: viewChildren,
        });
        yield* TestHost.settle;
        yield* play.expect(build).toHaveAttributes({
          "data-lf-playground-delivered": "",
          title: /^Delivered to /,
        });

        // Editing marks the changed control and switches submit to "edited".
        play.root.send(
          viewRead({ tone: "bold", stream: "audit; display: none" }, { seen: 2 }),
        );
        yield* TestHost.settle;
        yield* play.expect(build).toHaveAttributes({
          "data-lf-playground-submit": "edited",
          "aria-pressed": "false",
          title: /^Changed since /,
        });
        yield* play.expect(boldRadio).toHaveAttribute("data-lf-playground-changed", "");
        yield* play
          .expect(titleInput)
          .toHaveAttribute("data-lf-playground-changed", false);

        // `settled` suppresses `data-lf-playground-changed` and "Changed since" title.
        play.root.setProps({
          state: verbs({ choose: chosen }),
          id: "card",
          attrs: { id: "card", label: "Which card?", settled: "" },
          children: viewChildren,
        });
        yield* TestHost.settle;
        yield* play
          .expect(boldRadio)
          .toHaveAttribute("data-lf-playground-changed", false);
        yield* play.expect(build).toHaveAttribute("title", false);

        // `readonly` disables every control and button and clears submit state.
        play.root.setProps({
          state: verbs({ choose: chosen }),
          id: "card",
          attrs: { id: "card", label: "Which card?" },
          children: viewChildren,
          readonly: true,
        });
        yield* TestHost.settle;
        yield* play.expect(titleInput).toBeDisabled();
        yield* play.expect(build).toBeDisabled();
        yield* play.expect(build).toHaveAttribute("data-lf-playground-submit", false);
      }),
    { layer },
  );
});

// ---------- 4. Mounted <lf-playground> DOM, Form, revision, script, and keyboard tests ----------

const FIELD = "data-lf-playground-field-";
const CHOSEN = "data-lf-playground-chosen";
const SUBMIT = "[data-lf-playground-submit]";
const PLAYGROUND_SPEC = { unit: "widget", record: { kind: "value" } };

const PLAYGROUND_REGISTRY = {
  $layer: { identity: "lf-playground-story" },
  $modules: { "lf-playground": true },
  $states: {
    "lf-playground": {
      tune: { writer: "user", definition: {} },
      choose: { writer: "user", definition: {} },
    },
  },
  "lf-playground": {
    question: "choose",
    verbs: {
      tune: { ...PLAYGROUND_SPEC, writer: "user" },
      choose: { ...PLAYGROUND_SPEC, writer: "user" },
    },
  },
  "lf-sample": { demo: { when: { interactive: [false] } } },
  "lf-group": {},
};

let mountSeq = 0;
let logSeq = 0;

/** Mount one or more `<lf-playground>` widgets in an isolated `mountTree` with an
 *  in-memory log wired into `applicationState` and `CommandDispatch`. */
async function mountPlayground(html, { keys = false, beforeLoad, onMount } = {}) {
  sessionStorage.clear();
  adoptRegistry(PLAYGROUND_REGISTRY);
  applicationState.identify(1);

  /** @type {Array<{ id: string, seq: number, kind: "action", widget: string, verb: string, detail: any, says?: string, revision: number, attempt: string }>} */
  let events = [];
  /** @type {Set<string>} */
  const withdrawn = new Set();
  const authored = new Map();
  const descriptors = new Map();
  let taken = ++mountSeq * 1000;

  const walk = (markup) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = markup;
    for (const el of tpl.content.querySelectorAll("lf-playground[id]")) {
      if (!authored.has(el.id))
        authored.set(el.id, {
          tag: "lf-playground",
          specs: new Map([
            ["tune", PLAYGROUND_SPEC],
            ["choose", PLAYGROUND_SPEC],
          ]),
          positions: {},
          state: {
            tune: { action: null, value: null, detail: {} },
            choose: { action: null, value: null, detail: {} },
          },
        });
      descriptors.set(el.id, {
        id: el.id,
        tag: "lf-playground",
        document: { kind: "page", revision: 1 },
        declaration: PLAYGROUND_REGISTRY["lf-playground"],
        quoted: Boolean(el.closest("lf-sample")),
      });
    }
    let unnamed = 0;
    return walkSource(tpl.content, {
      keyOf: (el) => el.id || `${el.localName}-${++unnamed}`,
    });
  };

  const adopt = () => {
    const live = events.filter((e) => !withdrawn.has(e.id));
    const latest = new Map();
    for (const e of live) latest.set(`${e.widget}\0${e.verb}`, e.id);
    const desired = [...latest.values()];
    const throughSeq = ++logSeq;
    applicationState.adopt(
      servedState({
        taken: ++taken,
        reading: `pg-${taken}`,
        events: live,
        browser: {
          basis: { through_seq: throughSeq },
          views: {
            1: {
              basis: { through_seq: throughSeq },
              undo: [],
              questions: [],
              document: {
                projection: {
                  entries: live.map((event) => ({
                    event,
                    coordinate: [event.widget, event.widget, event.verb],
                    spec: PLAYGROUND_SPEC,
                    scope: "page",
                    value: event.detail,
                    restated: [],
                    rank: null,
                    in_force: latest.get(`${event.widget}\0${event.verb}`) === event.id,
                  })),
                  desired,
                },
              },
            },
          },
        },
      }),
      {
        ...applicationState.peek().document,
        registry: PLAYGROUND_REGISTRY,
        authored: new Map(authored),
        descriptors: new Map(descriptors),
      },
    );
  };

  const append = (widget, verb, detail, says) => {
    const seq = ++logSeq;
    const event = {
      id: `pg-ev-${taken}-${seq}`,
      seq,
      kind: "action",
      widget,
      verb,
      detail,
      ...(says !== undefined && { says }),
      revision: 1,
      attempt: `pg-att-${taken}-${seq}`,
    };
    events = [...events, event];
    adopt();
    return event;
  };

  const layer = Layer.succeed(
    CommandDispatch,
    /** @type {any} */ ({
      recordWidgetAction: (identity, action) => {
        const ev = append(identity.id, action.verb, action.detail, action.says);
        return Promise.resolve({ id: ev.id });
      },
    }),
  );

  let container = document.createElement("div");
  document.body.append(container);
  let currentHtml = html;
  let tree = null;
  let cleanupScript = null;

  const open = async (markup, hooks = {}) => {
    currentHtml = markup;
    const nodes = walk(markup);
    adopt();
    tree = mountTree(container, nodes, { keys, layer });
    await drawSettled();
    cleanupScript = (await hooks.beforeLoad?.(container)) ?? null;
    document.dispatchEvent(new Event("lf-page-interface"));
    await drawSettled();
    if (hooks.onMount) {
      const more = await hooks.onMount(container);
      if (more) {
        const prev = cleanupScript;
        cleanupScript = () => {
          more();
          prev?.();
        };
      }
    }
  };

  await open(html, { beforeLoad, onMount });

  const formOf = (id) =>
    /** @type {HTMLFormElement} */ (container.querySelector(`#${id} form`));
  const hostOf = (id) => /** @type {HTMLElement} */ (container.querySelector(`#${id}`));
  const flush = async () => {
    window.dispatchEvent(new Event("pagehide"));
    await drawSettled();
  };
  const setField = async (el, value, { event = "input" } = {}) => {
    if (el.type === "checkbox" || el.type === "radio") el.checked = Boolean(value);
    else if (el.tagName === "SELECT" && el.multiple && Array.isArray(value)) {
      for (const opt of el.options) opt.selected = value.includes(opt.value);
    } else el.value = String(value);
    el.dispatchEvent(new Event(event, { bubbles: true }));
    await drawSettled();
  };
  const pressPreset = async (id, button) => {
    hostOf(id).dispatchEvent(
      Object.assign(new Event("command"), { command: "--set", source: button }),
    );
    await drawSettled();
  };
  const submit = async (form, button = form.querySelector(SUBMIT)) => {
    form.dispatchEvent(
      Object.assign(new Event("submit", { bubbles: true, cancelable: true }), {
        submitter: button,
      }),
    );
    await drawSettled();
  };
  const reset = async (form) => {
    form.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }));
    await drawSettled();
  };
  const undoLast = async () => {
    const last = [...events].reverse().find((e) => !withdrawn.has(e.id));
    assert.ok(last, "nothing to undo");
    withdrawn.add(last.id);
    adopt();
    await drawSettled();
  };
  const clearVerb = async (widget, verb) => {
    for (const e of events)
      if (e.widget === widget && e.verb === verb) withdrawn.add(e.id);
    adopt();
    await drawSettled();
  };
  const revise = async (
    nextHtml,
    { clearChoose = [], clearTune = [], setTune = {}, afterRevise } = {},
  ) => {
    currentHtml = nextHtml;
    const nodes = walk(nextHtml);
    for (const widget of clearChoose) {
      for (const e of events)
        if (e.widget === widget && e.verb === "choose") withdrawn.add(e.id);
    }
    for (const widget of clearTune) {
      for (const e of events)
        if (e.widget === widget && e.verb === "tune") withdrawn.add(e.id);
    }
    for (const [widget, values] of Object.entries(setTune)) {
      for (const e of events)
        if (e.widget === widget && e.verb === "tune") withdrawn.add(e.id);
      if (values !== null) {
        const seq = ++logSeq;
        events = [
          ...events,
          {
            id: `pg-ev-${taken}-${seq}`,
            seq,
            kind: "action",
            widget,
            verb: "tune",
            detail: { values },
            revision: 1,
            attempt: `pg-att-${taken}-${seq}`,
          },
        ];
      }
    }
    adopt();
    tree.revise(nodes);
    await drawSettled();
    if (afterRevise) {
      await afterRevise(container);
      await drawSettled();
    }
  };
  const remount = async (nextHtml = currentHtml, hooks = {}) => {
    cleanupScript?.();
    cleanupScript = null;
    tree?.close();
    container.remove();
    container = document.createElement("div");
    document.body.append(container);
    await open(nextHtml, hooks);
  };

  return {
    get container() {
      return container;
    },
    host: hostOf,
    form: formOf,
    get actions() {
      return events.filter((e) => !withdrawn.has(e.id));
    },
    get allActions() {
      return events;
    },
    last: (verb) =>
      [...events]
        .filter((e) => !withdrawn.has(e.id) && (!verb || e.verb === verb))
        .at(-1),
    pushLog: async (widget, verb, detail) => {
      append(widget, verb, detail);
      await drawSettled();
    },
    flush,
    setField,
    pressPreset,
    submit,
    reset,
    undo: undoLast,
    clearVerb,
    revise,
    remount,
    close: () => {
      cleanupScript?.();
      cleanupScript = null;
      tree?.close();
      container.remove();
      for (const id of authored.keys())
        for (const name of ["mine", "logged"])
          documentRuntime.registry.set(Kept.family({ id, name }), undefined);
      sessionStorage.clear();
    },
  };
}

test("mounted hidden field holds page script edits across remount, reset, immediate submit, and undo", async () => {
  const markup = `<lf-playground id="query-config" controls="top"><form>
    <input type="hidden" name="filters" value='{"region":"eu-west-1"}'>
    <button type="reset">Reset</button><button>Use these settings</button></form>
    <input id="region-filter" type="text">
    <output name="summary"><span id="task"></span></output></lf-playground>`;
  const wire = (root) => {
    const form = root.querySelector("#query-config form");
    const editor = root.querySelector("#region-filter");
    const task = root.querySelector("#task");
    const draw = () => {
      const { region } = JSON.parse(form.elements.filters.value);
      if (editor.value !== region) editor.value = region;
      task.textContent = `Implement every alerts for region ${region}.`;
    };
    editor.addEventListener("input", () => {
      form.elements.filters.value = JSON.stringify({ region: editor.value });
      form.elements.filters.dispatchEvent(new Event("input", { bubbles: true }));
    });
    form.addEventListener("input", ({ target }) => target !== editor && draw());
    draw();
  };
  const pg = await mountPlayground(markup, { beforeLoad: wire });
  try {
    const editor = () => pg.container.querySelector("#region-filter");
    await pg.setField(editor(), "us-east-1");
    await pg.flush();
    assert.deepEqual(pg.last("tune").detail.values, {
      filters: '{"region":"us-east-1"}',
    });
    await pg.remount(markup, { beforeLoad: wire });
    assert.equal(editor().value, "us-east-1");

    await pg.reset(pg.form("query-config"));
    assert.equal(editor().value, "eu-west-1");

    // Pressing submit right after editing sends the script's updated hidden value and words.
    await pg.setField(editor(), "ap-south-1");
    await pg.submit(pg.form("query-config"));
    assert.deepEqual(pg.last("choose").detail, {
      values: { filters: '{"region":"ap-south-1"}' },
      changed: ["filters"],
      says: { summary: "Implement every alerts for region ap-south-1." },
    });
    await pg.undo();
    assert.equal(pg.host("query-config").hasAttribute(CHOSEN), false);
    assert.equal(editor().value, "ap-south-1");
  } finally {
    pg.close();
  }
});

test("mounted select keeps working configuration, blocks unsafe CSS property injection, and restores on preset/reset/undo", async () => {
  const markup = `<lf-playground id="sel-cfg" controls="top"><form>
    <button id="preset-co" commandfor="sel-cfg" command="--set" value="stream=checkout">Checkout</button>
    <select name="stream"><option value="checkout" selected>Checkout</option><option value="billing">Billing</option><option value="audit; display: none">Audit</option></select>
    <input type="hidden" name="filters" value='{"region":"eu-west-1"}'>
    <button type="reset">Reset</button><button>Use these settings</button></form>
    <output name="summary"><span id="sel-task"></span></output></lf-playground>`;
  const wire = (root) => {
    const form = root.querySelector("#sel-cfg form");
    const draw = () => {
      const { region } = JSON.parse(form.elements.filters.value);
      root.querySelector("#sel-task").textContent =
        `Implement ${form.elements.stream.value} alerts for region ${region}.`;
    };
    form.addEventListener("input", draw);
    draw();
  };
  const pg = await mountPlayground(markup, { beforeLoad: wire });
  try {
    const stream = () => pg.container.querySelector('select[name="stream"]');
    assert.equal(stream().value, "checkout");
    await pg.setField(stream(), "billing");
    await pg.flush();
    assert.equal(
      pg.container.querySelector("output[name=summary]").textContent,
      "Implement billing alerts for region eu-west-1.",
    );
    await pg.remount(markup, { beforeLoad: wire });
    assert.equal(stream().value, "billing");

    await pg.pressPreset("sel-cfg", pg.container.querySelector("#preset-co"));
    assert.equal(stream().value, "checkout");

    // Unsafe option value sets the data attribute without injecting a CSS custom property.
    await pg.setField(stream(), "audit; display: none");
    assert.equal(
      pg.host("sel-cfg").getAttribute(`${FIELD}stream`),
      "audit; display: none",
    );
    assert.equal(
      pg.host("sel-cfg").style.getPropertyValue("--lf-playground-field-stream"),
      "",
    );

    await pg.reset(pg.form("sel-cfg"));
    assert.equal(pg.host("sel-cfg").getAttribute(`${FIELD}stream`), "checkout");

    await pg.setField(stream(), "billing");
    await pg.submit(pg.form("sel-cfg"));
    assert.equal(pg.last("choose").detail.values.stream, "billing");
    assert.equal(
      pg.last("choose").detail.says.summary,
      "Implement billing alerts for region eu-west-1.",
    );
    await pg.undo();
    assert.equal(stream().value, "billing");
  } finally {
    pg.close();
  }
});

test("mounted multiple select formats block summary, restores options, and applies multi-value preset in option order", async () => {
  const markup = `<lf-playground id="rollout" controls="top"><form>
    <button id="preset-east" commandfor="rollout" command="--set" value="regions=ap-south&amp;regions=us-east">East</button>
    <select name="regions" multiple><option value="eu-west" selected>EU West</option><option value="us-east">US East</option><option value="ap-south">AP South</option></select>
    <button>Use these settings</button></form>
    <output name="summary"><p>Roll out to <output for="regions"></output>.</p>
    <ul><li>Keep the stable release available.</li><li>Watch error rates.</li></ul>
    <p>Record these settings.<br>Show me the config diff.</p>
    <pre>mode: stable
  </pre></output></lf-playground>`;
  const pg = await mountPlayground(markup);
  try {
    const sel = () => pg.container.querySelector('select[name="regions"]');
    const selected = () => [...sel().selectedOptions].map((o) => o.value);
    await pg.setField(sel(), ["eu-west", "ap-south"]);
    assert.equal(
      pg.container.querySelector("output[name=summary] p").textContent,
      "Roll out to eu-west, ap-south.",
    );
    assert.equal(
      pg.host("rollout").getAttribute(`${FIELD}regions`),
      "eu-west ap-south",
    );
    await pg.submit(pg.form("rollout"));
    assert.deepEqual(pg.last("choose").detail.values, {
      regions: ["eu-west", "ap-south"],
    });
    assert.equal(
      pg.last("choose").detail.says.summary,
      "Roll out to eu-west, ap-south.\nKeep the stable release available.\nWatch error rates.\nRecord these settings.\nShow me the config diff.\nmode: stable",
    );
    await pg.remount(markup);
    assert.deepEqual(selected(), ["eu-west", "ap-south"]);

    const east = pg.container.querySelector("#preset-east");
    await pg.pressPreset("rollout", east);
    assert.deepEqual(selected(), ["us-east", "ap-south"]);
    await pg.remount(markup);
    assert.deepEqual(selected(), ["us-east", "ap-south"]);
    assert.equal(
      pg.container.querySelector("#preset-east").getAttribute("aria-pressed"),
      "true",
    );
  } finally {
    pg.close();
  }
});

test("mounted password field toggled to type=text stays excluded from tune, choose, and reflected attributes", async () => {
  const markup = `<lf-playground id="account" label="Which account?"><form>
    <input type="password" name="key">
    <input name="who"><button>Send</button></form></lf-playground>`;
  const pg = await mountPlayground(markup);
  try {
    const key = pg.container.querySelector('[name="key"]');
    const who = pg.container.querySelector('[name="who"]');
    await pg.setField(key, "hunter");
    key.type = "text";
    await pg.setField(key, "hunter2");
    await pg.setField(who, "Ada");
    await pg.flush();
    await pg.submit(pg.form("account"));
    assert.equal(key.value, "hunter2");
    assert.deepEqual(pg.last("choose").detail.values, { who: "Ada" });
    assert.equal(pg.host("account").hasAttribute(`${FIELD}key`), false);
    assert.equal(JSON.stringify(pg.allActions).includes("hunter"), false);
  } finally {
    pg.close();
  }
});

test("mounted revisions keep surviving edits across DOM rewrapping, drop removed options, and update untouched defaults", async () => {
  // 1. Rewrapping `<label>` keeps `title`, dropping removed radio `bold` -> `quiet`.
  const card = (second) => `<lf-playground id="rev-card"><form>
    <label><input type="radio" name="tone" value="quiet" checked> Quiet</label>
    <label><input type="radio" name="tone" value="${second}"> ${second}</label>
    ${second === "calm" ? '<div id="box"><label><input name="title" value="Field note"></label></div>' : '<label><input name="title" value="Field note"></label>'}
    <button>Use these settings</button>
    <output name="summary">Use a <output for="tone"></output> tone.</output></form></lf-playground>`;
  let pg = await mountPlayground(card("bold"));
  try {
    await pg.setField(pg.container.querySelector('[value="bold"]'), true);
    await pg.setField(pg.container.querySelector('[name="title"]'), "Ridge note");
    await pg.flush();
    await pg.revise(card("calm"));
    assert.ok(pg.container.querySelector("#box"));
    assert.equal(pg.container.querySelector('[name="title"]').value, "Ridge note");
    assert.equal(pg.container.querySelector('[value="quiet"]').checked, true);
    assert.match(
      pg.container.querySelector("output[name=summary]").textContent,
      /quiet tone/,
    );
    await pg.submit(pg.form("rev-card"));
    assert.deepEqual(pg.last("choose").detail.values, {
      tone: "quiet",
      title: "Ridge note",
    });
  } finally {
    pg.close();
  }

  // 2. Untouched textarea default revision updates open tab and submits `changed: []`.
  const reply = (n) => `<lf-playground id="reply-pg"><form>
    <textarea name="reply">Affected ${n} customer workspaces.</textarea>
    <button>Record approved reply</button></form>
    <output name="summary">Record: <output for="reply"></output></output></lf-playground>`;
  pg = await mountPlayground(reply(43));
  try {
    assert.equal(
      pg.container.querySelector("textarea").value,
      "Affected 43 customer workspaces.",
    );
    await pg.revise(reply(34));
    assert.equal(
      pg.container.querySelector("textarea").value,
      "Affected 34 customer workspaces.",
    );
    assert.equal(
      pg.container.querySelector("output[for]").textContent,
      "Affected 34 customer workspaces.",
    );
    await pg.submit(pg.form("reply-pg"));
    assert.deepEqual(pg.last("choose").detail, {
      values: { reply: "Affected 34 customer workspaces." },
      changed: [],
      says: { summary: "Record: Affected 34 customer workspaces." },
    });
  } finally {
    pg.close();
  }

  // 3. Reverting an edit records `{}`; untouched fields take revised defaults across remount.
  const dinners = (squid, soup, tart) => `<lf-playground id="week"><form>
    <input name="monday" value="Tomato soup">
    <input name="tuesday" value="${squid}">
    <input name="wednesday" value="Mushroom pie">
    <input type="checkbox" name="soup"${soup ? " checked" : ""}>
    <input type="checkbox" name="tart"${tart ? " checked" : ""}>
    <button>Send it</button></form></lf-playground>`;
  pg = await mountPlayground(dinners("Grilled squid", true, false));
  try {
    const field = (n) => pg.container.querySelector(`[name="${n}"]`);
    await pg.setField(field("monday"), "Lentil soup");
    await pg.flush();
    await pg.setField(field("monday"), "Tomato soup");
    await pg.flush();
    await pg.setField(field("soup"), false);
    await pg.flush();
    await pg.setField(field("monday"), "Lentil soup");
    await pg.flush();
    const revised = dinners("Squid with peas", true, true);
    await pg.revise(revised);
    const checkValues = () => {
      assert.equal(field("monday").value, "Lentil soup");
      assert.equal(field("tuesday").value, "Squid with peas");
      assert.equal(field("wednesday").value, "Mushroom pie");
      assert.equal(field("soup").checked, false);
      assert.equal(field("tart").checked, true);
    };
    checkValues();
    await pg.remount(revised);
    checkValues();
    await pg.submit(pg.form("week"));
    assert.deepEqual(
      pg.actions.filter((e) => e.verb === "tune").map((e) => e.detail.values),
      [
        { monday: "Lentil soup" },
        {},
        { soup: false },
        { monday: "Lentil soup", soup: false },
      ],
    );
    assert.deepEqual(pg.last("choose").detail.changed, ["monday", "soup"]);
  } finally {
    pg.close();
  }
});

test("mounted choice changed after sending outlives restated rewrite across untouched, offered, withdrawn, and typed cases", async () => {
  const cases = {
    untouched: { worktop: null, tap: null, shows: ["oak", "brass"] },
    offered: { worktop: "laminate", tap: null, shows: ["laminate", "brass"] },
    withdrawn: { worktop: "ash", tap: null, shows: ["oak", "brass"] },
    typed: { worktop: null, tap: "copper", shows: ["oak", "copper"] },
  };
  const ids = Object.keys(cases);
  const kitchens = (options, checked, tap = "") =>
    ids
      .map(
        (id) =>
          `<lf-playground id="${id}"><form>${options
            .map(
              (w) =>
                `<input type="radio" name="worktop" value="${w}"${w === checked ? " checked" : ""}>`,
            )
            .join(
              "",
            )}<input name="tap" value="${tap}"><button>Send</button></form></lf-playground>`,
      )
      .join("");
  const v1 = kitchens(["laminate", "ash", "oak", "quartz"], "laminate");
  const v2 = kitchens(["laminate", "oak", "quartz"], "oak", "brass");
  const pg = await mountPlayground(v1);
  try {
    for (const [id, { worktop, tap }] of Object.entries(cases)) {
      await pg.setField(pg.host(id).querySelector('[name="tap"]'), "brass");
      await pg.setField(pg.host(id).querySelector('[value="quartz"]'), true);
      await pg.submit(pg.form(id));
      if (worktop) {
        await pg.setField(pg.host(id).querySelector(`[value="${worktop}"]`), true);
        await pg.flush();
      }
      if (tap) {
        await pg.setField(pg.host(id).querySelector('[name="tap"]'), tap);
        await pg.flush();
      }
    }
    // Mirror server restatement (`server/records/restatement.test.ts`): clears `choose` and
    // keeps only the fields changed after sending (`offered`, `withdrawn`, `typed`).
    await pg.revise(v2, {
      clearChoose: ids,
      setTune: {
        untouched: null,
        offered: { worktop: "laminate" },
        withdrawn: { worktop: "ash" },
        typed: { tap: "copper" },
      },
    });
    for (let pass = 0; pass < 2; pass++) {
      for (const [id, { shows }] of Object.entries(cases)) {
        assert.equal(
          pg.host(id).querySelector(`[value="${shows[0]}"]`).checked,
          true,
          `${id} pass ${pass}`,
        );
        assert.equal(
          pg.host(id).querySelector('[name="tap"]').value,
          shows[1],
          `${id} pass ${pass}`,
        );
      }
      if (pass === 0) await pg.remount(v2);
    }
  } finally {
    pg.close();
  }
});

test("mounted revision picks options a page script had disabled in checkboxes and multiple select", async () => {
  const kinds = ["boxes", "list"];
  const source = (picked) =>
    kinds
      .map((kind) => {
        const opts = ["walk", "kayak", "canyon"].map((o) => {
          const on = picked.includes(o);
          return kind === "boxes"
            ? `<input type="checkbox" name="outing" value="${o}"${on ? " checked" : ""}>`
            : `<option value="${o}"${on ? " selected" : ""}>${o}</option>`;
        });
        const fields =
          kind === "boxes"
            ? opts.join("")
            : `<select name="outing" multiple>${opts.join("")}</select>`;
        return `<lf-playground id="${kind}"><form>${fields}<button>Send</button></form><p class="count"></p></lf-playground>`;
      })
      .join("");
  const wire = (root) => {
    const drawAll = () => {
      for (const host of root.querySelectorAll("lf-playground")) {
        const form = host.querySelector("form");
        const options = [...form.querySelectorAll("input, option")];
        const picked = options.filter((o) => o.checked || o.selected);
        for (const o of options) o.disabled = picked.length > 1 && !picked.includes(o);
        host.querySelector(".count").textContent =
          picked.map((o) => o.value).join() || "none";
      }
    };
    root.addEventListener("input", drawAll);
    drawAll();
    return () => root.removeEventListener("input", drawAll);
  };
  const pg = await mountPlayground(source([]), { beforeLoad: wire });
  try {
    const opt = (kind, val) => pg.host(kind).querySelector(`[value="${val}"]`);
    await pg.setField(opt("boxes", "kayak"), true);
    await pg.setField(opt("boxes", "canyon"), true);
    await pg.setField(pg.host("list").querySelector("select"), ["kayak", "canyon"]);
    for (const kind of kinds) {
      assert.equal(opt(kind, "walk").disabled, true);
      await pg.submit(pg.form(kind));
    }
    const v2 = source(["walk", "kayak"]);
    await pg.revise(v2, { clearChoose: kinds, clearTune: kinds });
    for (let pass = 0; pass < 2; pass++) {
      for (const kind of kinds) {
        assert.equal(
          pg.host(kind).querySelector(".count").textContent,
          "walk,kayak",
          `${kind} pass ${pass}`,
        );
        assert.equal(opt(kind, "canyon").disabled, true, `${kind} pass ${pass}`);
      }
      if (pass === 0) await pg.remount(v2, { beforeLoad: wire });
    }
  } finally {
    pg.close();
  }
});

test("mounted output[for] and script-written words survive revisions and feed says.summary", async () => {
  // 1. Slider `<output for>` beside script-written `#words` across revisions and edits.
  const rowsHtml = (rows, drawn = String(rows), heading = "Rows") =>
    `<h1>${heading}</h1><lf-playground id="rows"><form>
    <input type="range" name="row" min="1" max="9" value="${rows}">
    <output for="row" id="number">${rows}</output>
    <output for="row" id="words">${rows} rows tall</output>
    <button>Use it</button></form>
    <output name="summary">Draw <output for="row">${drawn}</output> rows.</output></lf-playground>`;
  const wireRows = (root) => {
    const draw = () => {
      const value = root.querySelector('[name="row"]').value;
      const words = root.querySelector("#words");
      if (words.textContent !== `${value} rows tall`)
        words.textContent = `${value} rows tall`;
    };
    root.addEventListener("input", draw);
    draw();
  };
  let pg = await mountPlayground(rowsHtml(3, ""), { beforeLoad: wireRows });
  try {
    const says = (n) => {
      assert.equal(pg.container.querySelector('[name="row"]').value, String(n));
      assert.equal(pg.container.querySelector("#number").textContent, String(n));
      assert.equal(
        pg.container.querySelector("output[name=summary]").textContent,
        `Draw ${n} rows.`,
      );
      assert.equal(pg.container.querySelector("#words").textContent, `${n} rows tall`);
    };
    says(3);
    await pg.revise(rowsHtml(3, "", "Rows again"));
    says(3);
    await pg.revise(rowsHtml(5));
    says(5);
    await pg.setField(pg.container.querySelector('[name="row"]'), "6");
    says(6);
    await pg.revise(rowsHtml(2));
    assert.equal(pg.container.querySelector('[name="row"]').value, "6");
    await pg.setField(pg.container.querySelector('[name="row"]'), "7");
    says(7);
  } finally {
    pg.close();
  }

  // 2. Script-written `.said` text inside label/option/p/button/b/output[for], with & without revision.
  const owns = { same: "", more: " or so" };
  const shelvesHtml = (n) => {
    const w = `${n} shelves for £${n}0`;
    return Object.entries(owns)
      .map(
        ([id, own]) => `<lf-playground id="${id}" data-own="${own}"><form>
        <label><span class="said">${w}</span><input type="range" name="count" min="1" max="9" value="${n}"></label>
        <label for="${id}-wood" class="said">${w}</label>
        <select name="wood" id="${id}-wood"><option value="pine" class="said">${w}</option></select>
        <p class="said">${w}</p><button class="said">${w}</button></form>
        <output name="summary">Put up <b class="said">${w}</b>: <output for="count" class="said">${w}</output>.</output></lf-playground>`,
      )
      .join("");
  };
  const wireShelves = (root) => {
    const price = () => {
      for (const host of root.querySelectorAll("lf-playground")) {
        const { value } = host.querySelector('[name="count"]');
        const words = `${value} shelves for £${value}0${host.dataset.own}`;
        for (const node of host.querySelectorAll(".said"))
          if (node.textContent !== words) node.textContent = words;
      }
    };
    root.addEventListener("input", price);
    price();
  };
  for (const saved of [false, true]) {
    pg = await mountPlayground(shelvesHtml(3), { beforeLoad: wireShelves });
    try {
      const checkSaid = (n) => {
        for (const [id, own] of Object.entries(owns)) {
          const all = [...pg.host(id).querySelectorAll(".said")].map(
            (el) => el.textContent,
          );
          assert.deepEqual(
            all,
            Array(7).fill(`${n} shelves for £${n}0${own}`),
            `${id} saved=${saved}`,
          );
        }
      };
      checkSaid(3);
      if (saved) {
        await pg.revise(shelvesHtml(5));
        checkSaid(5);
      }
      const n = saved ? 5 : 3;
      for (const [id, own] of Object.entries(owns)) {
        await pg.submit(pg.form(id));
        const words = `${n} shelves for £${n}0${own}`;
        assert.equal(
          pg.last("choose").detail.says.summary,
          `Put up ${words}: ${words}.`,
        );
      }
      for (const id of Object.keys(owns))
        await pg.setField(pg.host(id).querySelector('[name="count"]'), String(n + 1));
      checkSaid(n + 1);
    } finally {
      pg.close();
    }
  }
});

test("mounted revert after send outlasts author adoption of the sent value", async () => {
  const worktop = (top) =>
    `<lf-playground id="worktop"><form>${["laminate", "quartz"]
      .map(
        (v) =>
          `<input type="radio" name="top" value="${v}"${v === top ? " checked" : ""}>`,
      )
      .join("")}<button>Order it</button></form></lf-playground>`;
  const pg = await mountPlayground(worktop("laminate"));
  try {
    await pg.setField(pg.container.querySelector('[value="quartz"]'), true);
    await pg.submit(pg.form("worktop"));
    await pg.setField(pg.container.querySelector('[value="laminate"]'), true);
    await pg.flush();
    assert.deepEqual(pg.last("choose").detail.values, { top: "quartz" });
    assert.deepEqual(pg.last("tune").detail.values, { top: "laminate" });
    await pg.revise(worktop("quartz"));
    assert.equal(pg.container.querySelector('[value="laminate"]').checked, true);
    await pg.remount(worktop("quartz"));
    assert.equal(pg.container.querySelector('[value="laminate"]').checked, true);
  } finally {
    pg.close();
  }
});

test("mounted pre-load form.reset() leaves saved user settings intact, and revised script defaults fill only untouched fields", async () => {
  // 1. Script calling `form.reset()` before `lf-page-interface` leaves user edits intact (sent & unsent).
  const ids = ["sent", "unsent"];
  const vansHtml = ids
    .map(
      (id) => `<lf-playground id="${id}"><form>
      <input type="number" name="packers" value="4"><input name="note">
      <button>Book it</button><button type="reset">Reset</button></form></lf-playground>`,
    )
    .join("");
  const resetAtLoad = (root) => {
    for (const form of root.querySelectorAll("lf-playground form"))
      form.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }));
  };
  let pg = await mountPlayground(vansHtml, { beforeLoad: resetAtLoad });
  try {
    for (const id of ids) {
      await pg.setField(pg.host(id).querySelector('[name="packers"]'), "9");
      await pg.setField(pg.host(id).querySelector('[name="note"]'), "Side door");
      await pg.flush();
    }
    await pg.submit(pg.form("sent"));
    const countBefore = pg.allActions.length;
    for (let pass = 0; pass < 2; pass++) {
      await pg.remount(vansHtml, { beforeLoad: resetAtLoad });
      for (const id of ids) {
        assert.equal(pg.host(id).querySelector('[name="packers"]').value, "9");
        assert.equal(pg.host(id).querySelector('[name="note"]').value, "Side door");
      }
    }
    assert.equal(pg.allActions.length, countBefore);
    await pg.reset(pg.form("unsent"));
    assert.equal(pg.host("unsent").querySelector('[name="packers"]').value, "4");
    assert.deepEqual(pg.last("tune").detail.values, {});
  } finally {
    pg.close();
  }

  // 2. Revised script defaults fill only untouched `boxes`, preserving user's `packers` and `lift`.
  const vanHtml = `<lf-playground id="van"><form id="van-form">
    <input type="number" name="packers"><input type="number" name="boxes">
    <input type="checkbox" name="lift"><button>Book it</button></form></lf-playground>`;
  const scriptDefaults = (packers, boxes) => (root) => {
    const { elements } = root.querySelector("#van-form");
    elements.packers.value = String(packers);
    elements.boxes.value = String(boxes);
    elements.lift.checked = true;
  };
  pg = await mountPlayground(vanHtml, { beforeLoad: scriptDefaults(5, 20) });
  try {
    await pg.setField(pg.container.querySelector('[name="packers"]'), "3");
    await pg.submit(pg.form("van"));
    assert.deepEqual(pg.last("choose").detail.values, {
      packers: 3,
      boxes: 20,
      lift: true,
    });
    await pg.setField(pg.container.querySelector('[name="lift"]'), false);
    await pg.flush();
    await pg.remount(vanHtml, { beforeLoad: scriptDefaults(8, 30) });
    assert.equal(pg.container.querySelector('[name="packers"]').value, "3");
    assert.equal(pg.container.querySelector('[name="lift"]').checked, false);
    assert.equal(pg.container.querySelector('[name="boxes"]').value, "30");
    assert.deepEqual(pg.last("tune").detail.values, { packers: 3, lift: false });
  } finally {
    pg.close();
  }
});

test("mounted presets accept script clearing, rewrite number/color, ignore repeated Enter, and clear picks on empty values", async () => {
  // 1. Script clearing `city` on preset `country=Japan` is accepted (`acted: true`).
  const tripHtml = `<lf-playground id="trip"><form id="trip-form">
    <input name="country" value="France"><input name="city">
    <button id="japan" commandfor="trip" command="--set" value="country=Japan">Go to Japan</button>
    <button>Go there</button></form></lf-playground>`;
  let pg = await mountPlayground(tripHtml, {
    beforeLoad: (root) => {
      const { country, city } = root.querySelector("#trip-form").elements;
      country.addEventListener("input", () => {
        if (city.value) city.value = "";
      });
    },
  });
  try {
    await pg.setField(pg.container.querySelector('[name="city"]'), "Paris");
    await pg.pressPreset("trip", pg.container.querySelector("#japan"));
    assert.equal(pg.container.querySelector('[name="country"]').value, "Japan");
    await pg.submit(pg.form("trip"));
    assert.deepEqual(pg.last("choose").detail.values, { country: "Japan", city: "" });
  } finally {
    pg.close();
  }

  // 2. Empty number reset, color preset, double-press idempotence, and repeated Enter prevention.
  const tunedHtml = `<lf-playground id="tuned"><form>
    <button id="plum" commandfor="tuned" command="--set" value="accent=#8b4a5f">Plum</button>
    <input type="number" name="count" value="5">
    <input type="color" name="accent" value="#4f766f">
    <button type="reset">Reset</button><button>Use</button></form></lf-playground>`;
  pg = await mountPlayground(tunedHtml);
  try {
    const count = pg.container.querySelector('[name="count"]');
    const accent = pg.container.querySelector('[name="accent"]');
    const plum = pg.container.querySelector("#plum");
    await pg.setField(count, "");
    await pg.reset(pg.form("tuned"));
    assert.equal(count.value, "5");
    await pg.pressPreset("tuned", plum);
    assert.equal(accent.value, "#8b4a5f");
    await pg.setField(accent, "#123456");
    await pg.flush();
    const before = pg.actions.length;
    await pg.pressPreset("tuned", plum);
    await pg.pressPreset("tuned", plum);
    assert.equal(pg.actions.length, before + 1);
    await pg.undo();
    assert.equal(accent.value, "#123456");
    const repeatEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    plum.dispatchEvent(repeatEnter);
    assert.equal(repeatEnter.defaultPrevented, true);
  } finally {
    pg.close();
  }

  // 3. Preset with empty values clears `<select>` to `""` and radio group to none.
  const tileHtml = `<lf-playground id="tile"><form>
    <button id="undecided" commandfor="tile" command="--set" value="edge=&amp;glaze=">Undecided</button>
    <select name="edge"><option value="" disabled selected>Choose</option><option value="Round">Round</option></select>
    <input type="radio" name="glaze" value="matt"><input type="radio" name="glaze" value="gloss">
    <button>Build it</button></form></lf-playground>`;
  pg = await mountPlayground(tileHtml);
  try {
    const preset = pg.container.querySelector("#undecided");
    const edge = pg.container.querySelector('[name="edge"]');
    const gloss = pg.container.querySelector('[value="gloss"]');
    assert.equal(preset.getAttribute("aria-pressed"), "true");
    await pg.setField(edge, "Round");
    await pg.setField(gloss, true);
    assert.equal(preset.getAttribute("aria-pressed"), "false");
    await pg.pressPreset("tile", preset);
    assert.equal(edge.value, "");
    assert.equal(
      pg.container.querySelectorAll('input[type="radio"]:checked').length,
      0,
    );
    assert.equal(preset.getAttribute("aria-pressed"), "true");
  } finally {
    pg.close();
  }
});

test("mounted number inputs record numbers and null when cleared, and disabled/emptied selects submit null", async () => {
  const numHtml = `<lf-playground id="nums"><form>
    <input type="number" name="pounds"><input type="number" name="beds" value="4">
    <button>Send</button></form></lf-playground>`;
  let pg = await mountPlayground(numHtml);
  try {
    const pounds = () => pg.container.querySelector('[name="pounds"]');
    const beds = () => pg.container.querySelector('[name="beds"]');
    for (const digits of ["3", "35", "359", "3590"]) {
      await pg.setField(pounds(), digits);
      assert.equal(pounds().value, digits);
    }
    await pg.flush();
    assert.deepEqual(pg.last("tune").detail.values, { pounds: 3590 });
    await pg.setField(pounds(), "");
    await pg.setField(beds(), "");
    await pg.flush();
    assert.deepEqual(pg.last("tune").detail.values, { beds: null });
    await pg.remount(numHtml);
    assert.equal(pounds().value, "");
    assert.equal(beds().value, "");
  } finally {
    pg.close();
  }

  // Select whose picked option is disabled or emptied by a script submits `edge: null`.
  const shelvesHtml = ["disabled", "emptied"]
    .map(
      (id) => `<lf-playground id="${id}"><form id="${id}-form">
      <input type="radio" name="design" value="old">
      <select name="edge"><option value="Square">Square</option><option value="Round">Round</option></select>
      <button>Build it</button></form></lf-playground>`,
    )
    .join("");
  pg = await mountPlayground(shelvesHtml, {
    beforeLoad: (root) => {
      for (const id of ["disabled", "emptied"]) {
        const form = root.querySelector(`#${id}-form`);
        form.addEventListener("change", () => {
          const { design, edge } = form.elements;
          if (!design.checked) return;
          if (id === "disabled") edge.options[0].disabled = true;
          else edge.replaceChildren();
        });
      }
    },
  });
  try {
    for (const id of ["disabled", "emptied"]) {
      await pg.setField(pg.host(id).querySelector('[value="old"]'), true, {
        event: "change",
      });
      await pg.submit(pg.form(id));
      assert.deepEqual(pg.last("choose").detail.values, { design: "old", edge: null });
    }
  } finally {
    pg.close();
  }
});

test("mounted author withdrawals across select, radios, checkbox group, multiple select, empty option, and clamped slider", async () => {
  // 1. All 4 control kinds: withdrawing sent option / clamping slider max marks edited across remount.
  const variants = {
    select: {
      v1: '<select name="friday"><option value="Tacos">Tacos</option><option value="Curry" selected>Curry</option><option value="Pizza">Pizza</option></select>',
      v2: '<select name="friday"><option value="Tacos">Tacos</option><option value="Fajitas" selected>Fajitas</option><option value="Pizza">Pizza</option></select>',
      pick: (h) => [h.querySelector("select"), "Pizza"],
      picked: "Pizza",
    },
    radios: {
      v1: '<input type="radio" name="friday" value="curry" checked><input type="radio" name="friday" value="pizza">',
      v2: '<input type="radio" name="friday" value="fajitas" checked><input type="radio" name="friday" value="pizza">',
      pick: (h) => [h.querySelector('[value="pizza"]'), true],
      picked: "pizza",
    },
    group: {
      v1: '<input type="checkbox" name="friday" value="rice" checked><input type="checkbox" name="friday" value="naan" checked><input type="checkbox" name="friday" value="dal">',
      v2: '<input type="checkbox" name="friday" value="rice" checked><input type="checkbox" name="friday" value="dal">',
      pick: (h) => [h.querySelector('[value="dal"]'), true],
      picked: ["rice", "dal"],
    },
    slider: {
      v1: '<input type="range" name="friday" max="9" value="8">',
      v2: '<input type="range" name="friday" max="5" value="4">',
      pick: (h) => [h.querySelector('[name="friday"]'), "5"],
      picked: 5,
    },
  };
  const dinners = (ver) =>
    Object.entries(variants)
      .map(
        ([id, f]) =>
          `<lf-playground id="${id}"><form>${f[ver]}<input name="note"><button>Save</button></form></lf-playground>`,
      )
      .join("");
  let pg = await mountPlayground(dinners("v1"));
  try {
    for (const id of Object.keys(variants)) {
      await pg.setField(pg.host(id).querySelector('[name="note"]'), "Fajitas, please");
      await pg.submit(pg.form(id));
    }
    await pg.revise(dinners("v2"));
    for (const id of Object.keys(variants))
      assert.match(pg.host(id).querySelector(SUBMIT).title, /^Changed since /);
    await pg.remount(dinners("v2"));
    for (const [id, { pick, picked }] of Object.entries(variants)) {
      assert.match(pg.host(id).querySelector(SUBMIT).title, /^Changed since /);
      await pg.submit(pg.form(id));
      assert.match(pg.host(id).querySelector(SUBMIT).title, /^Sent to /);
      const [el, val] = pick(pg.host(id));
      await pg.setField(el, val);
      assert.match(pg.host(id).querySelector(SUBMIT).title, /^Changed since /);
      await pg.submit(pg.form(id));
      assert.deepEqual(pg.last("choose").detail.values, {
        friday: picked,
        note: "Fajitas, please",
      });
    }
  } finally {
    pg.close();
  }

  // 2. Progressive withdrawal (`3 -> 2 -> 1 -> 2`) preserves surviving `"us-east"` pick for sent & unsent.
  const allRegions = ["us-east", "eu-west", "ap-south"];
  const ids = ["sent", "unsent"];
  const regionsHtml = (offered) =>
    ids
      .map(
        (id) =>
          `<lf-playground id="${id}"><form>${offered
            .map((r) => `<input type="checkbox" name="ticked" value="${r}">`)
            .join("")}<select name="listed" multiple>${offered
            .map((r) => `<option value="${r}">${r}</option>`)
            .join("")}</select><button>Send</button></form></lf-playground>`,
      )
      .join("");
  pg = await mountPlayground(regionsHtml(allRegions));
  try {
    for (const id of ids) {
      await pg.setField(pg.host(id).querySelector('[value="us-east"]'), true);
      await pg.setField(pg.host(id).querySelector('[value="ap-south"]'), true);
      await pg.setField(pg.host(id).querySelector("select"), ["us-east", "ap-south"]);
      await pg.flush();
    }
    await pg.submit(pg.form("sent"));
    for (const offered of [
      allRegions.slice(0, 2),
      allRegions.slice(0, 1),
      allRegions.slice(0, 2),
    ]) {
      const next = regionsHtml(offered);
      await pg.revise(next);
      for (let pass = 0; pass < 2; pass++) {
        for (const id of ids) {
          const boxes = [...pg.host(id).querySelectorAll('input[type="checkbox"]')];
          assert.deepEqual(
            boxes.map((b) => b.checked),
            offered.map((r) => r === "us-east"),
          );
          assert.deepEqual(
            [...pg.host(id).querySelector("select").selectedOptions].map(
              (o) => o.value,
            ),
            ["us-east"],
          );
        }
        assert.match(pg.host("sent").querySelector(SUBMIT).title, /^Changed since /);
        if (pass === 0) await pg.remount(next);
      }
    }
  } finally {
    pg.close();
  }

  // 3. Withdrawing a select's sent empty `""` option restores its default `"Curry"`.
  const dishHtml = (none) =>
    `<lf-playground id="friday"><form><select name="dish">${none}<option value="Curry" selected>Curry</option></select><button>Save</button></form></lf-playground>`;
  pg = await mountPlayground(dishHtml('<option value="">None</option>'));
  try {
    await pg.setField(pg.container.querySelector("select"), "");
    await pg.submit(pg.form("friday"));
    await pg.revise(dishHtml(""));
    assert.equal(pg.container.querySelector("select").value, "Curry");
  } finally {
    pg.close();
  }
});

test("mounted silent script mutations on input, submit, or neither are captured at press with dynamic arrays", async () => {
  const rounds = [
    ["A1", true, "near", "Prints", "10"],
    ["B1", false, "far", "Maps", "30"],
  ];
  const expected = rounds.map(([backup, power, row, words, total]) => ({
    backup,
    power,
    row,
    sign: words,
    guest: [`${words} A`, `${words} B`],
    total,
    act: "book",
  }));
  const markup = `<lf-playground id="stall"><form id="stall-form">
    <input type="number" name="tables">
    <select name="backup"><option value=""></option><option value="A1">A1</option><option value="B1">B1</option></select>
    <input type="checkbox" name="power">
    <input type="radio" name="row" value="near"><input type="radio" name="row" value="far">
    <input name="sign">
    <span id="gone"><input name="gone"></span><span id="rows"></span>
    <input type="hidden" name="total" value="">
    <output name="summary">Book it for £<output for="total"></output>.</output>
    <button name="act" value="book">Book it</button></form></lf-playground>`;

  for (const when of ["input", "submit", "neither"]) {
    let round = 0;
    let drawn = false;
    let setNow = null;
    const wire = (root) => {
      const form = root.querySelector("#stall-form");
      const rows = (...guests) => {
        root.querySelector("#gone")?.remove();
        const box = root.querySelector("#rows");
        box.innerHTML = guests.map((g) => `<input name="guest" title="${g}">`).join("");
        [...box.querySelectorAll("input")].forEach((f, i) => {
          f.value = guests[i];
        });
      };
      const set = () => {
        const [backup, power, row, words, total] = rounds[round++ % 2];
        const byName = (n) => form.querySelectorAll(`[name="${n}"]`);
        byName("backup")[0].value = backup;
        byName("power")[0].checked = power;
        for (const r of byName("row")) r.checked = r.value === row;
        byName("sign")[0].value = words;
        byName("total")[0].value = total;
        rows(`${words} A`, `${words} B`);
      };
      setNow = set;
      const onInput = () => when === "input" && set();
      const onSubmit = () => when === "submit" && set();
      root.addEventListener("input", onInput);
      form.addEventListener("submit", onSubmit);
      if (drawn) rows("", "");
      return () => {
        root.removeEventListener("input", onInput);
        form.removeEventListener("submit", onSubmit);
      };
    };
    const pg = await mountPlayground(markup, { beforeLoad: wire });
    try {
      for (const turn of [0, 1]) {
        if (turn > 0) await pg.undo();
        if (when === "input") {
          await pg.setField(
            pg.container.querySelector('[name="tables"]'),
            String(turn + 2),
          );
        } else if (when === "neither") {
          setNow();
        }
        await pg.submit(pg.form("stall"));
        const sent = {
          ...expected[turn],
          tables: when === "input" ? turn + 2 : null,
        };
        const { detail } = pg.last("choose");
        assert.deepEqual(detail.values, sent, `${when} round ${turn}`);
        assert.equal(detail.says.summary, `Book it for £${sent.total}.`);
        for (const key of ["backup", "row", "total"])
          assert.ok(detail.changed.includes(key));
        assert.deepEqual(JSON.parse(pg.host("stall").getAttribute(CHOSEN)), sent);
      }
      // After remount where script redraws dynamic `guest` inputs, Leaf fills them back.
      drawn = true;
      await pg.remount(markup, { beforeLoad: wire });
      assert.equal(pg.container.querySelector('[name="guest"]').value, "Maps A");
      assert.equal(pg.container.querySelector('[name="total"]').value, "30");
      assert.equal(
        pg.host("stall").querySelector(SUBMIT).getAttribute("aria-pressed"),
        "true",
      );
    } finally {
      pg.close();
    }
  }
});

test("mounted keyboard digits offer answers around a form only when empty/action-only and honor disabled, external, and required fields", async () => {
  const answers = ["refund", "fix", "escalate", "close"]
    .map(
      (w) =>
        `<button name="act" value="${w}">${w[0].toUpperCase()}${w.slice(1)}</button>`,
    )
    .join("");
  const note = '<textarea name="note"></textarea>';
  const slider = '<input type="range" name="pounds" value="5">';
  const asks = {
    ticket: note + answers,
    budget: slider + answers,
    survey: `${note}<button>Send my answers</button>`,
    approve: "<button>Approve</button>",
    mixed: `${note}<button>Send my note</button>${answers}`,
  };
  const markup =
    Object.entries(asks)
      .map(
        ([id, form]) =>
          `<lf-playground id="${id}"><form>${form}</form></lf-playground>`,
      )
      .join("") +
    `<input name="hours" form="later-form" value="4">
     <lf-playground id="ship"><form><button id="yes" name="act" value="ship">Ship</button><button name="act" value="wait">Wait</button></form></lf-playground>
     <lf-playground id="later"><form id="later-form"><button name="act" value="delay">Delay</button></form></lf-playground>
     <lf-playground id="read"><form><input type="checkbox" required><button name="act" value="agree">Agree</button></form></lf-playground>`;
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  const pg = await mountPlayground(markup, {
    keys: true,
    beforeLoad: (root) => {
      root.querySelector("#yes").disabled = true;
    },
  });
  try {
    assert.ok(warnings.some((w) => w.includes("which has no name")));
    const scopeNames = (id) =>
      (pg.host(id).getAttribute("data-lf-key-scope") ?? "")
        .split(/\s+/)
        .filter(Boolean);
    const hasQuestionScope = (id) => scopeNames(id).includes(`question:widget:${id}`);
    const hostScopeName = (id) =>
      scopeNames(id).find((name) => !name.startsWith("question:"));

    // Only `ticket`, `approve`, and `ship` (empty/action-only forms) offer question digits around the form.
    assert.equal(hasQuestionScope("ticket"), true);
    assert.equal(hasQuestionScope("approve"), true);
    assert.equal(hasQuestionScope("ship"), true);
    assert.equal(hasQuestionScope("budget"), false);
    assert.equal(hasQuestionScope("survey"), false);
    assert.equal(hasQuestionScope("mixed"), false);
    assert.equal(hasQuestionScope("later"), false);
    assert.equal(hasQuestionScope("read"), false);

    // Focus a control inside `ship` to read its live key rows: disabled `yes` is unavailable.
    pg.host("ship").querySelector('[value="wait"]').focus();
    await drawSettled();
    const shipRows = keyReading(readAtom)?.input.scopes.find(
      ({ scope }) => scope === "question:widget:ship",
    )?.rows;
    assert.equal(shipRows?.[0]?.does, "unavailable");
    assert.equal(shipRows?.[1]?.does, "runs");

    // Dispatching question digit 1 on `approve` submits it.
    askKey({
      scope: "question:widget:approve",
      of: hostScopeName("approve"),
      command: "playground.choose",
    });
    await drawSettled();
    assert.equal(pg.last("choose").widget, "approve");

    // Dispatching question digit 3 on `ticket` submits `escalate`, and undo clears `aria-pressed`.
    askKey({
      scope: "question:widget:ticket",
      of: hostScopeName("ticket"),
      command: "playground.choose-3",
    });
    await drawSettled();
    assert.deepEqual(pg.last("choose").detail, {
      values: { note: "", act: "escalate" },
      changed: [],
      says: { act: "Escalate" },
    });
    assert.equal(
      pg
        .host("ticket")
        .querySelector('[value="escalate"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    await pg.undo();
    assert.equal(
      pg
        .host("ticket")
        .querySelector('[value="escalate"]')
        .getAttribute("aria-pressed"),
      "false",
    );

    // In-form digit 2 on `budget` submits `fix` beside its slider value; on `mixed`, submits `refund`.
    askKey({ scope: hostScopeName("budget"), command: "playground.choose-2" });
    await drawSettled();
    assert.deepEqual(pg.last("choose").detail.values, { pounds: 5, act: "fix" });
    askKey({ scope: hostScopeName("mixed"), command: "playground.choose-2" });
    await drawSettled();
    assert.deepEqual(pg.last("choose").detail.values, { note: "", act: "refund" });

    // Disabled button 1 on `ship` sends nothing; digit 2 submits `wait`.
    const beforeShip = pg.actions.length;
    askKey({
      scope: "question:widget:ship",
      of: hostScopeName("ship"),
      command: "playground.choose",
    });
    await drawSettled();
    assert.equal(pg.actions.length, beforeShip);
    askKey({
      scope: "question:widget:ship",
      of: hostScopeName("ship"),
      command: "playground.choose-2",
    });
    await drawSettled();
    assert.deepEqual(pg.last("choose").detail.values, { act: "wait" });
  } finally {
    console.warn = origWarn;
    pg.close();
  }
});

test("mounted settled explorers, multi-form scene isolation, revision+other-device sync, reworded summary, and script unit revision", async () => {
  // 1. Settled form with no submit button records preset & Enter (preventing default) and resets.
  const noSubmitHtml = `<lf-playground id="plan" settled><form id="plan-form">
    <input name="email"><input type="range" name="seats" min="1" max="9" value="3">
    <button id="big" commandfor="plan" command="--set" value="seats=9">Big team</button>
    <button type="reset">Start again</button></form></lf-playground>`;
  let pg = await mountPlayground(noSubmitHtml);
  try {
    await pg.pressPreset("plan", pg.container.querySelector("#big"));
    assert.deepEqual(pg.last("tune").detail.values, { seats: 9 });
    await pg.remount(noSubmitHtml);
    assert.equal(pg.container.querySelector('[name="seats"]').value, "9");
    await pg.reset(pg.form("plan"));
    assert.equal(pg.container.querySelector('[name="seats"]').value, "3");
    await pg.setField(pg.container.querySelector('[name="email"]'), "ada@example.com");
    const ev = new Event("submit", { bubbles: true, cancelable: true });
    pg.form("plan").dispatchEvent(ev);
    await drawSettled();
    assert.equal(ev.defaultPrevented, true);
    await pg.flush();
    assert.deepEqual(pg.last("tune").detail.values, { email: "ada@example.com" });
  } finally {
    pg.close();
  }

  // 2. Two settled explorers keep values across remount and update untouched `points` on revision.
  const rings = (key, points) =>
    ["first", "second"]
      .map(
        (id) => `<lf-playground id="${id}" settled><form>
        <input type="checkbox" name="replica">
        <input type="radio" name="load" value="even" checked><input type="radio" name="load" value="skewed">
        <input name="key" value="${key}">
        <select name="hash"><option value="md5">md5</option><option value="fnv">fnv</option></select>
        <input type="number" name="points" value="${points}">
        <input type="number" name="servers" value="4"></form>
        <button id="${id}-busy" commandfor="${id}" command="--set" value="servers=9">Busy</button></lf-playground>`,
      )
      .join("");
  pg = await mountPlayground(rings("user:1", 128));
  try {
    await pg.setField(pg.host("first").querySelector('[name="replica"]'), true);
    await pg.setField(pg.host("first").querySelector('[value="skewed"]'), true);
    await pg.setField(pg.host("first").querySelector('[name="key"]'), "cart:42");
    await pg.setField(pg.host("first").querySelector('[name="hash"]'), "fnv");
    await pg.pressPreset("first", pg.container.querySelector("#first-busy"));
    await pg.setField(pg.host("second").querySelector('[name="key"]'), "cart:7");
    await pg.flush();
    await pg.remount(rings("user:1", 128));
    assert.equal(pg.host("first").getAttribute(`${FIELD}key`), "cart:42");
    assert.equal(pg.host("second").getAttribute(`${FIELD}key`), "cart:7");
    await pg.revise(rings("user:2", 16));
    assert.equal(pg.host("first").querySelector('[name="points"]').value, "16");
    assert.equal(pg.host("second").querySelector('[name="points"]').value, "16");
    assert.equal(pg.host("first").querySelector('[name="key"]').value, "cart:42");
    assert.equal("points" in pg.last("tune").detail.values, false);
  } finally {
    pg.close();
  }

  // 3. Two-form playground: Reset on form 1 leaves scene form 0 intact; choose omits scene form 0.
  const cards = (zoom) =>
    ["explorer", "sender"]
      .map(
        (kind) => `<lf-playground id="${kind}"${kind === "explorer" ? " settled" : ""}>
        <form><select name="theme"><option value="light">light</option><option value="dark">dark</option></select>
        <input type="checkbox" name="grid"><input name="caption" value="A card"><input type="number" name="zoom" value="${zoom}"></form>
        <form><input type="number" name="radius" value="4">${kind === "explorer" ? "" : "<button>Use</button>"}<button type="reset">Reset</button></form>
        <p id="${kind}-says"><output for="theme"></output>, <output for="grid"></output>, <output for="caption"></output>, <output for="zoom"></output></p></lf-playground>`,
      )
      .join("");
  pg = await mountPlayground(cards(100));
  try {
    for (const kind of ["explorer", "sender"]) {
      const h = pg.host(kind);
      await pg.setField(h.querySelector('[name="theme"]'), "dark");
      await pg.setField(h.querySelector('[name="grid"]'), true);
      await pg.setField(h.querySelector('[name="caption"]'), `The ${kind}`);
      await pg.setField(h.querySelector('[name="radius"]'), "8");
    }
    await pg.flush();
    await pg.remount(cards(100));
    await pg.revise(cards(50));
    assert.equal(
      pg.container.querySelector("#sender-says").textContent,
      "dark, on, The sender, 50",
    );
    assert.equal(
      pg.container.querySelector("#explorer-says").textContent,
      "dark, on, The explorer, 50",
    );
    const forms = pg.host("sender").querySelectorAll("form");
    await pg.reset(forms[1]);
    assert.equal(
      pg.container.querySelector("#sender-says").textContent,
      "dark, on, The sender, 50",
    );
    await pg.submit(forms[1]);
    assert.deepEqual(pg.last("choose").detail.values, { radius: 4 });
  } finally {
    pg.close();
  }

  // 4. Simultaneous revision + other-device log update, reworded summary, and script unit revision.
  const lookHtml = (size, lead = "Do it") => `<lf-playground id="look"><form>
    <input type="number" name="size" value="${size}">
    <input type="radio" name="width" value="desktop" checked><input type="radio" name="width" value="phone">
    <button name="act" value="hold">Hold</button></form>
    <output name="summary">${lead} <output for="width"></output>.</output></lf-playground>`;
  pg = await mountPlayground(lookHtml(12));
  try {
    await pg.submit(pg.form("look"));
    await pg.pushLog("look", "tune", { values: { width: "phone" } });
    await pg.revise(lookHtml(7, "Now do it"));
    assert.equal(pg.container.querySelector('[name="size"]').value, "7");
    assert.equal(pg.container.querySelector('[value="phone"]').checked, true);
    assert.match(
      pg.container.querySelector("output[name=summary]").textContent,
      /^Now do it/,
    );
    // When `width` matches what was sent, `data-lf-playground-chosen` stays across rewording.
    await pg.pushLog("look", "tune", { values: {} });
    await pg.revise(lookHtml(12, "Still do it"));
    assert.match(pg.host("look").getAttribute(CHOSEN) ?? "", /hold/);
  } finally {
    pg.close();
  }

  // 5. Explorer settings outlast a script revision (`tickets` -> `fares`) across remount.
  const faresHtml = `<lf-playground id="fares" settled><form>
    <input type="range" name="riders" min="0" max="9" value="2">
    <input type="number" name="stops" value="3">
    <input type="checkbox" name="night"><input name="line" value="Harbour"></form>
    <p id="total"></p></lf-playground>`;
  let unit = "tickets";
  const wireFares = (root) => {
    const form = root.querySelector("#fares form");
    const draw = () => {
      root.querySelector("#total").textContent =
        `${Number(form.elements.riders.value) * Number(form.elements.stops.value)} ${unit}`;
    };
    form.addEventListener("input", draw);
    draw();
  };
  pg = await mountPlayground(faresHtml, { beforeLoad: wireFares });
  try {
    assert.equal(pg.container.querySelector("#total").textContent, "6 tickets");
    await pg.setField(pg.container.querySelector('[name="riders"]'), "3");
    await pg.setField(pg.container.querySelector('[name="stops"]'), "5");
    await pg.setField(pg.container.querySelector('[name="night"]'), true);
    await pg.setField(pg.container.querySelector('[name="line"]'), "Hill");
    await pg.flush();
    assert.equal(pg.container.querySelector("#total").textContent, "15 tickets");
    unit = "fares";
    await pg.remount(faresHtml, { beforeLoad: wireFares });
    assert.equal(pg.container.querySelector("#total").textContent, "15 fares");
    assert.equal(pg.container.querySelector('[name="riders"]').value, "3");
    assert.equal(pg.container.querySelector('[name="stops"]').value, "5");
    assert.equal(pg.container.querySelector('[name="night"]').checked, true);
    assert.equal(pg.container.querySelector('[name="line"]').value, "Hill");
  } finally {
    pg.close();
  }

  // 6. Live transition to `settled` with renamed/removed/added fields clears unsent marks
  //    even after remount and further edits, while still accepting another submission.
  const shifts = (attrs, fields) =>
    `<lf-playground id="shifts" label="Which shifts?"${attrs}><form>${fields}<output name="summary">Book <output for="day"></output>.</output><button>Save</button><button type="reset">Start again</button></form></lf-playground>`;
  const asked = shifts(
    "",
    '<input name="day" value="Monday"><input name="desk" value="Oak"><input name="till" value="noon">',
  );
  const ended = shifts(
    " settled",
    '<input name="day" value="Friday"><input name="hall" value="Oak"><input name="tea" value="green">',
  );
  pg = await mountPlayground(asked);
  try {
    const save = () => pg.host("shifts").querySelector("form > button");
    const assertQuiet = () => {
      assert.equal(
        pg.container.querySelectorAll("[data-lf-playground-changed]").length,
        0,
      );
      assert.equal(/Changed/.test(save().getAttribute("title") ?? ""), false);
    };
    await pg.setField(pg.container.querySelector('[name="day"]'), "Tuesday");
    await pg.submit(pg.form("shifts"));
    await pg.setField(pg.container.querySelector('[name="desk"]'), "Elm");
    assert.equal(
      pg.container.querySelectorAll("[data-lf-playground-changed]").length,
      1,
    );
    assert.match(save().getAttribute("title") ?? "", /Changed/);
    await pg.setField(pg.container.querySelector('[name="desk"]'), "Oak");
    await pg.revise(ended);
    assert.equal(pg.container.querySelector('[name="hall"]').value, "Oak");
    assertQuiet();
    await pg.remount(ended);
    assertQuiet();
    await pg.setField(pg.container.querySelector('[name="tea"]'), "black");
    assertQuiet();
    await pg.submit(pg.form("shifts"));
    assert.equal(save().getAttribute("aria-pressed"), "true");
    assert.equal(pg.last("choose").detail.values.tea, "black");
  } finally {
    pg.close();
  }
});

test("mounted candidate previews with external form= radios exclude nameless preview inputs and disable external controls when readonly", async () => {
  const inner = `<lf-playground id="candidates" controls="top">
    <form id="candidates-settings"><input type="range" name="radius" min="0" max="24" value="10">
    <button type="reset">Reset</button><button>Use these settings</button></form>
    <fieldset><input form="candidates-settings" type="radio" name="format" value="banner" checked>
    <input form="candidates-settings" type="radio" name="format" value="strip">
    <input id="preview-title" value="Checkout"></fieldset>
    <output name="summary">Build the <output for="format"></output>.</output></lf-playground>`;
  let pg = await mountPlayground(inner);
  try {
    await pg.setField(pg.container.querySelector("#preview-title"), "Release complete");
    assert.equal(pg.host("candidates").hasAttribute(`${FIELD}preview-title`), false);
    await pg.setField(pg.container.querySelector('[value="strip"]'), true);
    await pg.flush();
    assert.deepEqual(pg.last("tune").detail.values, { format: "strip" });
    await pg.remount(inner);
    assert.equal(pg.container.querySelector('[value="strip"]').checked, true);
    await pg.reset(pg.form("candidates"));
    assert.equal(pg.container.querySelector('[value="banner"]').checked, true);
    await pg.setField(pg.container.querySelector('[value="strip"]'), true);
    await pg.submit(pg.form("candidates"));
    assert.deepEqual(pg.last("choose").detail, {
      values: { radius: 10, format: "strip" },
      changed: ["format"],
      says: { summary: "Build the strip." },
    });
  } finally {
    pg.close();
  }

  // Quoted in `<lf-sample>`: external `form=` inputs are disabled too.
  pg = await mountPlayground(`<lf-sample id="quoted">${inner}</lf-sample>`);
  try {
    const enabledNamed = [
      ...pg.container.querySelectorAll("#candidates input[name]"),
    ].filter((el) => !el.disabled);
    assert.equal(enabledNamed.length, 0);
  } finally {
    pg.close();
  }
});
