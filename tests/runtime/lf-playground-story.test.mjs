/* The playground's update as stories (`Story`, effect/ui/testing): when its working
   configuration is recorded, what a tune from elsewhere replaces, and what the
   submission does, with no page behind it. The drawing, the author's form and the
   gestures on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  AgentName,
  PlaygroundMessage as Message,
  Playground,
  Show,
} from "../../packages/playground/widgets/lf-playground.js";

const parseChildren = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content, {
    declarations: {
      "lf-playground-output": undefined,
      "lf-playground-preset": undefined,
      "lf-playground-setting": undefined,
    },
  });
};

const verbs = ({
  tune = null,
  choose = null,
  available = true,
  undoable = false,
} = {}) => ({
  tune: {
    action: tune && { id: "t" },
    value: tune && "tune",
    detail: tune ? { values: tune } : {},
    available,
  },
  choose: {
    action: choose && { id: "c" },
    value: choose && "choose",
    detail: choose ?? {},
    available,
    unavailable: null,
    undoable,
  },
});

const defaultChildren = parseChildren(`
  <form>
    <input name="title" value="Field note">
    <input name="tone" value="quiet">
    <button>Use it</button>
  </form>
  <lf-playground-output>Build it.</lf-playground-output>
`);

const props = (state, children = defaultChildren) => ({
  state,
  id: "settings",
  attrs: { id: "settings" },
  children,
});

const settleKept = (s) => {
  for (const { command } of [...s.pending])
    if (command.name.startsWith("leaf/Kept")) s.resolve(command, Component.noop);
};
// Leaf delivers each recorded gesture, and a pause still running ends with the story.
const settle = (s) => {
  for (const { command } of [...s.pending])
    s.resolve(
      command,
      command.name === "leaf/RecordAction" ? "admitted" : Component.noop,
    );
};

/** @param {unknown} state @param {(s: any) => void} body */
const story = (state, body) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(state));
    body(s);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync);

const edited = (edits, fields = null) => Message.ReadForm({ fields, edits });
// The form sent by a button with no name.
const sent = Message.Submitted({
  name: "",
  value: "",
  says: "Use it",
  instruction: "",
});

const names = (s) => s.pending.map(({ command }) => command.name);
const command = (s, name) => {
  const pending = s.pending.find(({ command }) => command.name === name);
  assert.ok(pending, `expected ${name} among ${names(s)}`);
  return pending.command;
};

test("an edit is recorded once input pauses, with no field the user left alone", () =>
  story(verbs(), (s) => {
    s.send(edited({ title: "Ridge note" }));
    assert.deepEqual(s.model.retained, { title: true });
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args, {
      verb: "tune",
      detail: { values: { title: "Ridge note" } },
      says: "Changed the playground's settings",
    });
    assert.deepEqual(s.model.retained, { title: false });
  }));

test("a tune from elsewhere replaces only the fields this tab has no unrecorded edit in", () =>
  story(verbs(), (s) => {
    s.send(edited({ title: "Typing" }));
    settleKept(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Other tab", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.values, { title: "Typing", tone: "bold" });
    assert.deepEqual(s.model.retained, { title: true });
  }));

test("words saved while the page's scripts load stand over older ones a reload kept", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, {
      ...props(verbs()),
      kept: { unsent: { title: "Older words" } },
    });
    s.send(edited({ title: "Newer words" }));
    settleKept(s);
    for (const { command } of [...s.pending])
      if (command.name === "PlaygroundPause") s.resolve(command, Message.Ended());
    const tune = command(s, "leaf/RecordAction");
    s.props((current) => ({
      ...current,
      state: verbs({ tune: tune.args.detail.values }),
      kept: {},
    }));
    s.resolve(tune, "admitted");
    settleKept(s);
    s.send(Message.ReadTune());
    settleKept(s);
    s.send(
      Message.RanScripts({
        fields: [
          ["title", "Field note"],
          ["tone", "quiet"],
        ].map(([name, initial]) => ({
          name,
          kind: "text",
          quoted: true,
          sent: true,
          disabled: false,
          options: [],
          input: {},
          initial,
        })),
        filled: {},
      }),
    );
    assert.equal(s.model.values.title, "Newer words");
    assert.deepEqual(s.model.retained, {});
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("an edit made while no tune can be recorded is recorded once one can", () =>
  story(verbs({ available: false }), (s) => {
    s.send(edited({ tone: "bold" }));
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    assert.ok(!names(s).includes("leaf/RecordAction"));
    assert.deepEqual(s.model.retained, { tone: true });
    settleKept(s);
    s.props((current) => ({ ...current, state: verbs() }));
    s.send(Message.ReadTune());
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    assert.equal(command(s, "leaf/RecordAction").args.verb, "tune");
  }));

test("Reset while no tune can be recorded holds only what the record has to let go of", () => {
  const tune = { title: "Ridge note" };
  return story(verbs({ tune, available: false }), (s) => {
    s.send(edited({ tone: "bold" }));
    settleKept(s);
    s.send(Message.WasReset({ names: ["title", "tone"] }));
    assert.deepEqual(command(s, "leaf/Kept.set").args.value, { title: "Field note" });
    settleKept(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune }),
      children: parseChildren(`
        <form><input name="title" value="Scree note"><input name="tone" value="calm"><button>Use it</button></form>
        <lf-playground-output>Build it.</lf-playground-output>`),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.values, { title: "Scree note", tone: "calm" });
    settleKept(s);
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, { values: {} });
  });
});

test("a preset pressed while no tune can be recorded is recorded once one can", () =>
  Effect.gen(function* () {
    const presetChildren = parseChildren(`
      <form>
        <input name="title" value="Field note">
        <input name="tone" value="quiet">
        <button>Use it</button>
  </form>
      <lf-playground-preset label="Bold">
        <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
      </lf-playground-preset>
      <lf-playground-output>Build it.</lf-playground-output>
    `);
    const s = yield* Story.make(
      Playground,
      props(verbs({ available: false }), presetChildren),
    );
    s.send(Message.PressedPreset({ settings: { tone: "bold" } }));
    settleKept(s);
    s.send(Message.Ended());
    settleKept(s);
    assert.ok(!names(s).includes("leaf/RecordAction"));
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Field note", tone: "quiet" } }),
    }));
    s.send(Message.ReadTune());
    assert.equal(s.model.values.tone, "bold");
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: { title: "Field note", tone: "bold" },
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("a preset pressed again puts back what the presets tried since had replaced", () =>
  story(verbs(), (s) => {
    const values = (title, tone) => assert.deepEqual(s.model.values, { title, tone });
    const press = (settings) => {
      s.send(Message.PressedPreset({ settings }));
      settleKept(s);
    };
    const goBack = () => {
      s.send(Message.WentBack({ names: ["title", "tone"] }));
      settle(s);
    };
    s.send(edited({ title: "My words" }));
    settleKept(s);
    press({ title: "Short" });
    press({ title: "Long", tone: "bold" });
    values("Long", "bold");
    press({ title: "Long", tone: "bold" });
    values("My words", "quiet");
    press({ title: "Short" });
    s.send(edited({ tone: "calm" }));
    settleKept(s);
    press({ title: "Short" });
    values("My words", "calm");
    press({ title: "Short" });
    goBack();
    values("My words", "calm");
    press({ title: "Short" });
    s.send(edited({ title: "Edited since" }));
    settleKept(s);
    press({ title: "Short" });
    goBack();
    values("Edited since", "calm");
    press({ title: "Short" });
    s.send(sent);
    settle(s);
    goBack();
    values("Short", "calm");
    press({ title: "Short" });
    values("Short", "calm");
  }));

test("sending the choice in force again records nothing", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(verbs({ choose: { values }, undoable: true }), (s) => {
    s.send(sent);
    assert.deepEqual(names(s), []);
  });
});

test("a press records what the choice in force lacks, as a field added since, and nothing else", () =>
  Effect.gen(function* () {
    const recorded = (tone, edits) =>
      Effect.gen(function* () {
        const children = parseChildren(
          `<form><input name="title" value="a">${tone}<button>Use it</button></form>`,
        );
        const choose = { values: { title: "a" } };
        const s = yield* Story.make(Playground, props(verbs({ choose }), children));
        if (edits) s.send(edited(edits));
        settleKept(s);
        s.send(sent);
        const made = s.pending
          .map(({ command }) => command.args)
          .filter(({ verb } = {}) => verb === "choose")
          .map(({ detail }) => detail.values);
        settle(s);
        return made;
      });
    const tone = (attrs = "") => `<input name="tone" value="quiet" ${attrs}>`;
    assert.deepEqual(yield* recorded(""), []);
    assert.deepEqual(yield* recorded(tone()), [{ title: "a", tone: "quiet" }]);
    assert.deepEqual(yield* recorded(tone(), { tone: "bold" }), [
      { title: "a", tone: "bold" },
    ]);
    assert.deepEqual(yield* recorded(tone("disabled"), { tone: "bold" }), []);
  }).pipe(Effect.scoped, Effect.runSync));

test("an edited configuration submits a replacement choice, recording its settings first", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(verbs({ choose: { values }, undoable: true }), (s) => {
    s.send(edited({ tone: "bold" }));
    settleKept(s);
    s.send(sent);
    const recorded = s.pending
      .filter(({ command }) => command.name === "leaf/RecordAction")
      .map(({ command }) => command.args.verb);
    assert.deepEqual(recorded, ["tune", "choose"]);
  });
});

test("a preset sets a control and a hidden field's data in one tune step", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(
      Playground,
      props(
        verbs(),
        parseChildren(`
          <form>
            <input name="tone" value="quiet">
            <input type="hidden" name="filters" value='{"level":"info"}'>
            <button>Use it</button>
  </form>
          <lf-playground-preset id="p-errors" label="Errors">
            <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
            <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
          </lf-playground-preset>
          <lf-playground-output>Build it.</lf-playground-output>
        `),
      ),
    );
    s.send(
      Message.PressedPreset({
        settings: { tone: "bold", filters: '{"level":"error"}' },
      }),
    );
    settleKept(s);
    s.send(Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: { tone: "bold", filters: '{"level":"error"}' },
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("kept unsent edits are pruned once the recorded tune holds them", () =>
  story(verbs(), (s) => {
    s.send(edited({ title: "Ridge note" }));
    settleKept(s);
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    settle(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Ridge note", tone: "quiet" } }),
      kept: { unsent: { title: "Ridge note" } },
    }));
    s.send(Message.ReadTune());
    const clear = command(s, "leaf/Kept.set");
    assert.equal(clear.args.value, undefined);
  }));

test("adopting another copy's kept edit updates values without starting a second pause", () =>
  story(verbs(), (s) => {
    s.props((current) => ({ ...current, kept: { unsent: { title: "Other copy" } } }));
    s.send(Message.ReadTune());
    assert.equal(s.model.values.title, "Other copy");
    assert.deepEqual(s.model.retained, { title: true });
    assert.ok(!names(s).includes("PlaygroundPause"));
  }));

test("a choice records what the form sends: its enabled fields, the button pressed and any words", () =>
  Effect.gen(function* () {
    const children = parseChildren(`
      <form>
        <input name="title" value="Field note">
        <input name="tone" value="quiet" disabled>
        <input type="submit" name="plan" value="solo">
        <input type="submit" name="plan" value="team">
      </form>`);
    const s = yield* Story.make(Playground, props(verbs(), children));
    s.send(
      Message.Submitted({
        name: "plan",
        value: "team",
        says: "Team, for £24",
        instruction: "Build it.",
      }),
    );
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: { title: "Field note", plan: "team" },
      changed: [],
      says: { plan: "Team, for £24" },
      instruction: "Build it.",
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("a button keeps its words, an answer reads pressed, and a note says where the choice stands", () => {
  const start = (values, buttons) => {
    const s = HtmlScene.start(
      Playground,
      props(
        verbs({ choose: { values }, undoable: true }),
        parseChildren(`<form><input name="seats" value="3">${buttons}</form>`),
      ),
    );
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, false);
    s.shared(AgentName, "Claude");
    return s;
  };
  const answers = `<button name="plan" value="solo">Solo</button>
    <button name="plan" value="team">Team</button>`;
  for (const [seats, stands, undo] of [
    ["3", "✓ Sent to Claude", "Undo"],
    ["9", "Changed since you sent it to Claude", ""],
  ])
    for (const [values, buttons, words] of [
      [{ plan: "team" }, answers, "Team"],
      [{}, "<button>Use it</button>", "Use it"],
    ]) {
      const s = start({ seats, ...values }, buttons);
      const standing = Locator.attr(
        "data-lf-playground-submit",
        seats === "3" ? "chosen" : "edited",
      );
      s.expect(standing).toHaveText(words);
      if (values.plan) {
        s.expect(standing).toHaveAttribute("aria-pressed", "true");
        s.expect(Locator.attr("value", "solo")).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      }
      s.expect(Locator.className("lf-playground-undo")).toHaveCount(undo ? 1 : 0);
      s.mounted(
        Show,
        Message.ReadPage({
          shut: [],
          startsEmpty: true,
          showsOutput: false,
          labels: [],
        }),
      );
      s.expect(Locator.className("lf-playground-note")).toHaveText(stands + undo);
    }
});

test("a refused tune keeps edited values across intervening clicks and consecutive edits without retry loops, and clears Kept once admitted", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(verbs()));
    // First edit commits; optimistic pending tune arrives before server answers.
    s.send(edited({ tone: "bold" }));
    const kept1 = command(s, "leaf/Kept.set").args.value;
    assert.deepEqual(kept1, { tone: "bold" });
    settleKept(s);
    s.props((current) => ({ ...current, kept: { unsent: kept1 } }));
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    const tune1 = command(s, "leaf/RecordAction");
    s.keepPending(tune1);
    assert.deepEqual(s.model.retained, { tone: false });

    // Optimistic pending tune and an intervening click (e.g. opening a disclosure) must not
    // clear retained edits or Kept while RecordAction is in flight.
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Field note", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    s.send(Message.Ended());
    assert.deepEqual(s.model.retained, { tone: false });
    assert.ok(!names(s).includes("leaf/Kept.set"));

    // Refusal drops the optimistic tune from state: values stay edited, and later clicks
    // do not retry the unchanged tune or schedule a Pause loop.
    s.props((current) => ({ ...current, state: verbs() }));
    s.send(Message.ReadTune());
    s.resolve(tune1, "refused");
    assert.deepEqual(s.model.values, { title: "Field note", tone: "bold" });
    assert.deepEqual(s.model.retained, { tone: false });
    s.send(Message.Ended());
    assert.ok(!names(s).includes("leaf/RecordAction"));
    assert.ok(!names(s).includes("PlaygroundPause"));

    // A second edit keeps the first refused edit in Kept and in the next tune payload.
    s.send(edited({ title: "Ridge note" }));
    const kept2 = command(s, "leaf/Kept.set").args.value;
    assert.deepEqual(kept2, { tone: "bold", title: "Ridge note" });
    settleKept(s);
    s.props((current) => ({ ...current, kept: { unsent: kept2 } }));
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    const tune2 = command(s, "leaf/RecordAction");
    s.keepPending(tune2);
    assert.deepEqual(tune2.args.detail, {
      values: { title: "Ridge note", tone: "bold" },
    });

    // Once admitted, retained and Kept clear cleanly.
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Ridge note", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    s.resolve(tune2, "admitted");
    assert.deepEqual(s.model.retained, {});
    assert.equal(command(s, "leaf/Kept.set").args.value, undefined);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("revising authored field defaults refreshes untouched values while keeping edits and tunes", () => {
  const revisedChildren = parseChildren(`
    <form>
      <input name="title" value="Updated note">
      <input name="tone" value="bold">
      <button>Use it</button>
  </form>
    <lf-playground-output>Build it.</lf-playground-output>
  `);
  // Untouched fields adopt the new defaults on live revision.
  story(verbs(), (s) => {
    s.props((current) => ({ ...current, children: revisedChildren }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.defaults, { title: "Updated note", tone: "bold" });
    assert.deepEqual(s.model.values, { title: "Updated note", tone: "bold" });
  });
  // An unsent local edit survives on its revised field while untouched fields refresh.
  story(verbs(), (s) => {
    s.send(edited({ title: "Typing" }));
    settleKept(s);
    s.props((current) => ({ ...current, children: revisedChildren }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.defaults, { title: "Updated note", tone: "bold" });
    assert.deepEqual(s.model.values, { title: "Typing", tone: "bold" });
    assert.deepEqual(s.model.retained, { title: true });
  });
  // A recorded tune stays standing while defaults refresh for added fields, removed fields
  // and Reset.
  story(verbs({ tune: { title: "Saved", tone: "quiet" } }), (s) => {
    s.props((current) => ({
      ...current,
      children: parseChildren(`
        <form>
          <input name="title" value="Updated note">
          <input name="radius" value="8">
          <button>Use it</button>
  </form>
        <lf-playground-output>Build it.</lf-playground-output>
      `),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.defaults, {
      title: "Updated note",
      radius: "8",
    });
    assert.deepEqual(s.model.values, {
      title: "Saved",
      radius: "8",
    });
    s.send(Message.WasReset({ names: ["title", "radius"] }));
    assert.deepEqual(s.model.values, {
      title: "Updated note",
      radius: "8",
    });
  });
});

// A tab open on a form while its author saves new versions and Leaf takes each record.
const conversation = (s, choose = null) => {
  const recorded = () => {
    const tune = command(s, "leaf/RecordAction");
    const { values } = tune.args.detail;
    s.props((current) => ({ ...current, state: verbs({ tune: values, choose }) }));
    s.resolve(tune, "admitted");
    settleKept(s);
    return values;
  };
  const set = (...edits) => {
    for (const [name, value] of edits) {
      s.send(edited({ [name]: value }));
      settleKept(s);
    }
  };
  const pause = () => {
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    return recorded();
  };
  return {
    recorded,
    set,
    pause,
    edit: (...edits) => {
      set(...edits);
      return pause();
    },
    author: (title, tone) => {
      s.props((current) => ({
        ...current,
        children: parseChildren(`
          <form><input name="title" value="${title}"><input name="tone" value="${tone}"><button>Use it</button></form>
          <lf-playground-output>Build it.</lf-playground-output>`),
      }));
      s.send(Message.ReadTune());
    },
  };
};

test("the record holds what the user set, so the other fields follow the author", () =>
  story(verbs({ tune: { title: "Ridge note" } }), (s) => {
    const { author, edit, recorded } = conversation(s);
    author("Ridge note", "loud");
    assert.deepEqual(s.model.values, { title: "Ridge note", tone: "loud" });
    // The title stays the user's though the author now writes the same words.
    assert.deepEqual(edit(["tone", "bold"]), {
      title: "Ridge note",
      tone: "bold",
    });
    author("Scree note", "calm");
    assert.deepEqual(s.model.values, { title: "Ridge note", tone: "bold" });
    // Put back to the author's values, they are the author's again.
    assert.deepEqual(edit(["title", "Scree note"], ["tone", "calm"]), {});
    assert.deepEqual(s.model.retained, {});
    author("Fell note", "quiet");
    assert.deepEqual(s.model.values, { title: "Fell note", tone: "quiet" });
    // Reset gives back every field, one whose value the author has since taken included.
    assert.deepEqual(edit(["title", "Ridge note"]), { title: "Ridge note" });
    author("Ridge note", "quiet");
    s.send(Message.WasReset({ names: ["title", "tone"] }));
    assert.deepEqual(recorded(), {});
    assert.deepEqual(s.model.retained, {});
    author("Scree note", "quiet");
    assert.deepEqual(s.model.values, { title: "Scree note", tone: "quiet" });
  }));

const ridge = { values: { title: "Ridge note", tone: "quiet" }, changed: ["title"] };

test("a value the user goes back to after sending another is theirs, though the page has it", () => {
  // The author takes up what was sent, before the record holds the way back or after.
  for (const first of ["the record", "the author"])
    story(verbs({ tune: { title: "Ridge note" }, choose: ridge }), (s) => {
      const { author, set, pause } = conversation(s, ridge);
      set(["title", "Field note"]);
      const back = () => assert.deepEqual(pause(), { title: "Field note" });
      if (first === "the record") back();
      author("Ridge note", "bold");
      assert.deepEqual(s.model.values, { title: "Field note", tone: "bold" }, first);
      if (first === "the author") back();
      author("Scree note", "calm");
      assert.deepEqual(s.model.values, { title: "Field note", tone: "calm" }, first);
    });
});

test("a field sent as the page had it stays the author's as the user changes another", () =>
  story(verbs({ tune: { title: "Ridge note" }, choose: ridge }), (s) => {
    const { author, edit } = conversation(s, ridge);
    author("Field note", "calm");
    assert.deepEqual(edit(["title", "Scree note"]), { title: "Scree note" });
    author("Field note", "loud");
    assert.deepEqual(s.model.values, { title: "Scree note", tone: "loud" });
  }));

test("a form that sends nothing refreshes untouched field defaults and drops removed select options on revision", () =>
  Effect.gen(function* () {
    const fields = (title, tone, note) =>
      parseChildren(`
      <form>
        <input name="title" value="${title}">
        <select name="tone">
          <option value="quiet" selected>Quiet</option>
          <option value="${tone}">${tone}</option>
        </select>
        <input name="note" value="${note}">
  </form>
    `);
    const s = yield* Story.make(Playground, {
      ...props(undefined, fields("Field note", "bold", "Keep me")),
    });
    s.send(edited({ tone: "bold" }));
    settleKept(s);
    s.send(edited({ note: "My note" }));
    settleKept(s);
    const revise = (tone) => {
      s.props((current) => ({
        ...current,
        children: fields("Revised note", tone, "Changed default"),
      }));
      s.send(Message.ReadTune());
      settleKept(s);
    };
    revise("bold");
    assert.deepEqual(s.model.values, {
      title: "Revised note",
      tone: "bold",
      note: "My note",
    });
    revise("calm");
    assert.deepEqual(s.model.defaults, {
      title: "Revised note",
      tone: "quiet",
      note: "Changed default",
    });
    assert.deepEqual(s.model.values, {
      title: "Revised note",
      tone: "quiet",
      note: "My note",
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("an explorer keeps what the user set, records none of it, and lets go of what they put back or reset", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(
      Playground,
      props(
        verbs(),
        parseChildren(
          `<form><input name="title" value="Field note"><input name="tone" value="quiet"></form>`,
        ),
      ),
    );
    // What the tab keeps once the gesture that `message` starts has ended.
    let unsent;
    const keptAfter = (message) => {
      for (const each of [message, Message.ReadTune(), Message.Ended()]) {
        s.send(each);
        for (const { command } of s.pending)
          if (command.name === "leaf/Kept.set") unsent = command.args.value;
        settleKept(s);
        s.props((current) => ({ ...current, kept: { unsent } }));
      }
      return unsent;
    };
    assert.deepEqual(keptAfter(edited({ title: "Ridge note" })), {
      title: "Ridge note",
    });
    assert.deepEqual(keptAfter(Message.PressedPreset({ settings: { tone: "loud" } })), {
      title: "Ridge note",
      tone: "loud",
    });
    assert.deepEqual(keptAfter(edited({ title: "Field note" })), { tone: "loud" });
    assert.equal(keptAfter(Message.WasReset({ names: ["title", "tone"] })), undefined);
    assert.deepEqual(s.model.values, { title: "Field note", tone: "quiet" });
    assert.ok(!names(s).includes("leaf/RecordAction"));
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

for (const button of ["", "<button>Use it</button>"])
  test(`kept edits return to the fields that still take them ${button ? "in a form that is sent" : "in an explorer"}`, () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Playground, {
        ...props(
          verbs(),
          parseChildren(`
            <form>
              <input name="title" value="Revised note">
              <select name="tone"><option>calm</option><option>quiet</option></select>
              <input name="size" value="8">${button}
            </form>`),
        ),
        kept: { unsent: { title: "Ridge note", tone: "bold", renamed: "Words" } },
      });
      assert.deepEqual(s.model.values, {
        title: "Ridge note",
        tone: "calm",
        size: "8",
      });
      settle(s);
    }).pipe(Effect.scoped, Effect.runSync));
