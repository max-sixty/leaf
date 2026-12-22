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
  Playground,
  PlaygroundMessage as Message,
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
  <aside>
    <input name="title" value="Field note">
    <input name="tone" value="quiet">
  </aside>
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
      command.name === "leaf/RecordAction" || command.name === "leaf/TakeBack"
        ? "admitted"
        : Component.noop,
    );
};

/** @param {unknown} state @param {(s: any) => void} body */
const story = (state, body) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(state));
    body(s);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync);

const names = (s) => s.pending.map(({ command }) => command.name);
const command = (s, name) => {
  const pending = s.pending.find(({ command }) => command.name === name);
  assert.ok(pending, `expected ${name} among ${names(s)}`);
  return pending.command;
};

test("an edit is recorded once input pauses, as one tune of what the user set", () =>
  story(verbs(), (s) => {
    s.send(Message.Edited({ name: "title", value: "Ridge note" }));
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
    s.send(Message.Edited({ name: "title", value: "Typing" }));
    settleKept(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Other tab", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.values, { title: "Typing", tone: "bold" });
    assert.deepEqual(s.model.retained, { title: true });
  }));

test("an edit made while no tune can be recorded is recorded once one can", () =>
  story(verbs({ available: false }), (s) => {
    s.send(Message.Edited({ name: "tone", value: "bold" }));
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
    s.send(Message.Edited({ name: "tone", value: "bold" }));
    settleKept(s);
    s.send(Message.Reset());
    assert.deepEqual(command(s, "leaf/Kept.set").args.value, { title: "Field note" });
    settleKept(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune }),
      children: parseChildren(`
        <aside><input name="title" value="Scree note"><input name="tone" value="calm"></aside>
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
      <aside>
        <input name="title" value="Field note">
        <input name="tone" value="quiet">
      </aside>
      <lf-playground-preset label="Bold">
        <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
      </lf-playground-preset>
      <lf-playground-output>Build it.</lf-playground-output>
    `);
    const s = yield* Story.make(
      Playground,
      props(verbs({ available: false }), presetChildren),
    );
    s.send(Message.PressedPreset({ index: 0 }));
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

test("the submission withdraws the choice its values and instruction match", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(
    verbs({ choose: { values, instruction: "Build it." }, undoable: true }),
    (s) => {
      s.send(Message.Choose());
      assert.deepEqual(command(s, "leaf/TakeBack").args, { verb: "choose" });
      assert.ok(!names(s).includes("leaf/RecordAction"));
    },
  );
});

test("an edited configuration submits a replacement choice, recording its settings first", () => {
  const values = { title: "Field note", tone: "quiet" };
  story(
    verbs({ choose: { values, instruction: "Build it." }, undoable: true }),
    (s) => {
      s.send(Message.Edited({ name: "tone", value: "bold" }));
      settleKept(s);
      s.send(Message.Choose());
      const recorded = s.pending
        .filter(({ command }) => command.name === "leaf/RecordAction")
        .map(({ command }) => command.args.verb);
      assert.deepEqual(recorded, ["tune", "choose"]);
    },
  );
});

test("a slice joins with the value the log already holds for it", () =>
  story(
    verbs({ tune: { title: "Field note", tone: "quiet", scale: { size: 3 } } }),
    (s) => {
      assert.deepEqual(s.model.pending, { scale: { size: 3 } });
      s.send(
        Message.CollectedReports({
          reports: [
            { slices: { scale: { default: { size: 1 }, editor: "scale-editor" } } },
          ],
        }),
      );
      assert.deepEqual(s.model.values.scale, { size: 3 });
      assert.deepEqual(s.model.defaults.scale, { size: 1 });
      assert.deepEqual(s.model.pending, {});
    },
  ));

test("each edit a child sets holds, and setting the values held changes nothing", () =>
  story(verbs(), (s) => {
    s.send(
      Message.CollectedReports({
        reports: [{ slices: { filters: { default: "", editor: "editor" } } }],
      }),
    );
    s.send(Message.SetValues({ values: { filters: "n" } }));
    settleKept(s);
    s.send(Message.SetValues({ values: { filters: "na" } }));
    settleKept(s);
    assert.equal(s.model.values.filters, "na");
    const before = s.model;
    s.send(Message.SetValues({ values: s.model.values }));
    assert.equal(s.model, before);
  }));

test("a preset applies fields and declared slices in one tune step and refuses undeclared targets", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(
      Playground,
      props(
        verbs(),
        parseChildren(`
          <aside>
            <input name="title" value="Field note">
            <input name="tone" value="quiet">
          </aside>
          <lf-playground-preset id="p-errors" label="Errors">
            <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
            <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
          </lf-playground-preset>
        `),
      ),
    );
    // Before `filters` declares, pressing the preset refuses without mutating values.
    s.send(Message.PressedPreset({ index: 0 }));
    assert.equal(
      command(s, "PlaygroundRefusal").args.words,
      "preset Errors names no field or slice filters",
    );
    assert.equal(s.model.values.tone, "quiet");
    settle(s);

    // A second child may still be mounting when the first reports its editor.
    const first = { slices: { limit: { default: 10 } } };
    s.send(Message.CollectedReports({ reports: [first] }));
    assert.ok(!names(s).includes("PlaygroundRefusal"));
    s.send(
      Message.CollectedReports({
        reports: [
          first,
          { slices: { filters: { default: { level: "info" }, editor: null } } },
        ],
      }),
    );
    s.send(Message.PressedPreset({ index: 0 }));
    settleKept(s);
    s.send(Message.Ended());
    assert.deepEqual(command(s, "leaf/RecordAction").args.detail, {
      values: { tone: "bold", filters: { level: "error" } },
    });
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("SettledSetup refuses unknown preset targets on field-only playgrounds and missing instructions", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(
      Playground,
      props(
        verbs(),
        parseChildren(`
          <aside>
            <input name="title" value="Field note">
            <input name="tone" value="quiet">
          </aside>
          <lf-playground-preset id="p-typo" label="Typo">
            <lf-playground-setting for="cutoff" value="10"></lf-playground-setting>
          </lf-playground-preset>
        `),
      ),
    );
    s.send(Message.SettledSetup());
    const refusals = s.pending
      .filter(({ command }) => command.name === "PlaygroundRefusal")
      .map(({ command }) => command.args.words);
    assert.deepEqual(refusals, [
      "preset Typo names no field or slice cutoff",
      "lf-playground needs an <lf-playground-output> or a child widget that sends PlaygroundMessage.SetInstruction({ text })",
    ]);
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

test("kept unsent edits are pruned once the recorded tune holds them", () =>
  story(verbs(), (s) => {
    s.send(Message.Edited({ name: "title", value: "Ridge note" }));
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

test("an unsent null slice value is kept and holds through a tune from elsewhere", () =>
  story(verbs(), (s) => {
    s.send(
      Message.CollectedReports({
        reports: [{ slices: { note: { default: "initial", editor: null } } }],
      }),
    );
    s.send(Message.SetValues({ values: { note: null } }));
    assert.deepEqual(command(s, "leaf/Kept.set").args.value, { note: null });
    settleKept(s);
    s.props((current) => ({
      ...current,
      state: verbs({ tune: { title: "Field note", tone: "bold" } }),
    }));
    s.send(Message.ReadTune());
    assert.equal(s.model.values.note, null);
  }));

test("adopting another copy's kept edit updates values without starting a second pause", () =>
  story(verbs(), (s) => {
    s.props((current) => ({ ...current, kept: { unsent: { title: "Other copy" } } }));
    s.send(Message.ReadTune());
    assert.equal(s.model.values.title, "Other copy");
    assert.deepEqual(s.model.retained, { title: true });
    assert.ok(!names(s).includes("PlaygroundPause"));
  }));

test("Revert restores the recorded choice without a redundant tune when the edit was unsent, and tunes back when already recorded", () => {
  const recorded = { title: "Field note", tone: "bold" };
  // Unsent edit (Pause not finished yet): Revert restores recorded values and posts no tune.
  story(
    verbs({
      tune: recorded,
      choose: { values: recorded, instruction: "Build it." },
      undoable: true,
    }),
    (s) => {
      s.send(Message.Edited({ name: "tone", value: "quiet" }));
      settleKept(s);
      s.send(Message.Revert());
      assert.deepEqual(s.model.values, recorded);
      assert.deepEqual(s.model.retained, {});
      assert.ok(!names(s).includes("leaf/RecordAction"));
      assert.ok(names(s).includes("PlaygroundFocusSubmit"));
    },
  );
  // Already-tuned edit: Revert restores recorded values, instruction, and posts a tune back.
  story(
    verbs({
      tune: { title: "Draft", tone: "quiet" },
      choose: { values: recorded, instruction: "Build it." },
      undoable: true,
    }),
    (s) => {
      s.send(Message.ReadInstruction({ text: "Draft instruction." }));
      s.send(Message.Revert());
      assert.deepEqual(s.model.values, recorded);
      assert.equal(s.model.authoredInstruction, "Build it.");
      assert.deepEqual(command(s, "leaf/RecordAction").args, {
        verb: "tune",
        detail: { values: { tone: "bold" } },
        says: "Changed the playground's settings",
      });
      assert.ok(names(s).includes("PlaygroundFocusSubmit"));
    },
  );
});

test("authored output drift and added fields relabel Submit to Update choice without showing a dead-end Revert control", () => {
  const recorded = { title: "Field note", tone: "bold" };
  const start = (state, children = defaultChildren) => {
    const s = HtmlScene.start(Playground, props(state, children));
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, false);
    return s;
  };

  // Authored <lf-playground-output> wording changed while values still match:
  // Submit says "Update choice", no Revert note renders, and Revert leaves authoredInstruction intact.
  const outputDrift = verbs({
    tune: recorded,
    choose: { values: recorded, instruction: "Old wording." },
    undoable: true,
  });
  const driftScene = start(outputDrift);
  driftScene
    .expect(Locator.className("lf-playground-submit"))
    .toHaveText("Update choice");
  driftScene.expect(Locator.className("lf-playground-revert")).toHaveCount(0);
  story(outputDrift, (s) => {
    s.send(Message.Revert());
    assert.equal(s.model.authoredInstruction, "Build it.");
    assert.ok(!names(s).includes("PlaygroundFocusSubmit"));
  });

  // Page revision added a new field (`radius`) missing from the recorded choice:
  // Submit says "Update choice" and omits the dead-end Revert control.
  const addedFieldChildren = parseChildren(`
    <aside>
      <input name="title" value="Field note">
      <input name="tone" value="quiet">
      <input type="range" name="radius" min="0" max="24" value="8">
    </aside>
    <lf-playground-output>Build it.</lf-playground-output>
  `);
  const addedScene = start(
    verbs({
      tune: recorded,
      choose: { values: recorded, instruction: "Build it." },
      undoable: true,
    }),
    addedFieldChildren,
  );
  addedScene
    .expect(Locator.className("lf-playground-submit"))
    .toHaveText("Update choice");
  addedScene.expect(Locator.className("lf-playground-revert")).toHaveCount(0);
});

test("a refused tune keeps edited values across intervening clicks and consecutive edits without retry loops, and clears Kept once admitted", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(verbs()));
    // First edit commits; optimistic pending tune arrives before server answers.
    s.send(Message.Edited({ name: "tone", value: "bold" }));
    const kept1 = command(s, "leaf/Kept.set").args.value;
    assert.deepEqual(kept1, { tone: "bold" });
    settleKept(s);
    s.props((current) => ({ ...current, kept: { unsent: kept1 } }));
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    const tune1 = command(s, "leaf/RecordAction");
    s.keepPending(tune1);
    assert.deepEqual(s.model.retained, { tone: false });

    // Optimistic pending tune and an intervening click (e.g. Show instruction) must not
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
    s.send(Message.Edited({ name: "title", value: "Ridge note" }));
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

test("required submitted fields disable submission until filled, while dialog fields do not", () => {
  const requiredChildren = parseChildren(`
    <form method="dialog">
      <input type="radio" name="scene" value="light" required>
    </form>
    <aside>
      <label><input type="radio" name="timing" value="a" required> A</label>
      <label><input type="radio" name="timing" value="b"> B</label>
      <input type="number" name="limit" required>
    </aside>
    <lf-playground-output>Ship it.</lf-playground-output>
  `);
  const startScene = (state) => {
    const s = HtmlScene.start(Playground, props(state, requiredChildren));
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, false);
    return s;
  };

  // Unset required radio keeps Submit disabled even when the other required field is filled.
  startScene(verbs({ tune: { timing: null, limit: 0 } }))
    .expect(Locator.className("lf-playground-submit"))
    .toHaveAttribute("aria-disabled", "true");

  // Filling submitted required fields (including 0) enables Submit while dialog radio stays unset.
  startScene(verbs({ tune: { timing: "a", limit: 0 } }))
    .expect(Locator.className("lf-playground-submit"))
    .toHaveAttribute("aria-disabled", false);

  // An unset required radio alone blocks Choose; picking it unblocks Choose; blanking limit blocks it again.
  Effect.gen(function* () {
    const s = yield* Story.make(Playground, props(verbs(), requiredChildren));
    const edit = (name, value) => {
      s.send(Message.Edited({ name, value }));
      for (const { command: c } of [...s.pending])
        if (c.name.startsWith("leaf/Kept")) s.resolve(c, Component.noop);
        else if (c.name === "PlaygroundPause") s.keepPending(c);
    };

    edit("limit", 0);
    s.send(Message.Choose());
    assert.ok(!names(s).includes("leaf/RecordAction"));

    edit("timing", "a");
    s.send(Message.Choose());
    assert.ok(
      s.pending.some(
        ({ command: c }) => c.name === "leaf/RecordAction" && c.args.verb === "choose",
      ),
    );
    settle(s);

    edit("limit", null);
    s.send(Message.Choose());
    assert.ok(!names(s).includes("leaf/RecordAction"));
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync);

  // Undoing an already-recorded choice stays allowed even if a required field is empty.
  Effect.gen(function* () {
    const s = yield* Story.make(
      Playground,
      props(
        verbs({
          choose: { values: { timing: null, limit: null }, instruction: "Ship it." },
          undoable: true,
        }),
        requiredChildren,
      ),
    );
    s.send(Message.Choose());
    assert.equal(command(s, "leaf/TakeBack").args.verb, "choose");
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("revising authored field defaults refreshes untouched values while keeping edits, tunes, and slice defaults", () => {
  const revisedChildren = parseChildren(`
    <aside>
      <input name="title" value="Updated note">
      <input name="tone" value="bold">
    </aside>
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
    s.send(Message.Edited({ name: "title", value: "Typing" }));
    settleKept(s);
    s.props((current) => ({ ...current, children: revisedChildren }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.defaults, { title: "Updated note", tone: "bold" });
    assert.deepEqual(s.model.values, { title: "Typing", tone: "bold" });
    assert.deepEqual(s.model.retained, { title: true });
  });
  // A recorded tune stays standing while defaults refresh for added fields, removed fields,
  // slice preservation, and Reset.
  story(verbs({ tune: { title: "Saved", tone: "quiet" } }), (s) => {
    s.send(
      Message.CollectedReports({
        reports: [{ slices: { scale: { default: { size: 1 }, editor: "scale-ed" } } }],
      }),
    );
    s.props((current) => ({
      ...current,
      children: parseChildren(`
        <aside>
          <input name="title" value="Updated note">
          <input name="radius" value="8">
        </aside>
        <lf-playground-output>Build it.</lf-playground-output>
      `),
    }));
    s.send(Message.ReadTune());
    assert.deepEqual(s.model.defaults, {
      scale: { size: 1 },
      title: "Updated note",
      radius: "8",
    });
    assert.deepEqual(s.model.values, {
      scale: { size: 1 },
      title: "Saved",
      radius: "8",
    });
    s.send(Message.Reset());
    assert.deepEqual(s.model.values, {
      scale: { size: 1 },
      title: "Updated note",
      radius: "8",
    });
  });
});

test("the record holds what the user set, so the other fields follow the author", () =>
  story(verbs({ tune: { title: "Ridge note", later: 3 } }), (s) => {
    const author = (title, tone) => {
      s.props((current) => ({
        ...current,
        children: parseChildren(`
          <aside><input name="title" value="${title}"><input name="tone" value="${tone}"></aside>
          <lf-playground-output>Build it.</lf-playground-output>`),
      }));
      s.send(Message.ReadTune());
    };
    const edit = (...edits) => {
      for (const [name, value] of edits) {
        s.send(Message.Edited({ name, value }));
        settleKept(s);
      }
      s.resolve(command(s, "PlaygroundPause"), Message.Ended());
      return recorded();
    };
    const recorded = () => {
      const tune = command(s, "leaf/RecordAction");
      const { values } = tune.args.detail;
      s.props((current) => ({ ...current, state: verbs({ tune: values }) }));
      s.resolve(tune, "admitted");
      settleKept(s);
      return values;
    };
    author("Ridge note", "loud");
    assert.deepEqual(s.model.values, { title: "Ridge note", tone: "loud" });
    // The title stays the user's though the author now writes the same words, and a slice
    // whose child has yet to mount stays in the record.
    assert.deepEqual(edit(["tone", "bold"]), {
      title: "Ridge note",
      tone: "bold",
      later: 3,
    });
    author("Scree note", "calm");
    assert.deepEqual(s.model.values, { title: "Ridge note", tone: "bold" });
    // Put back to the author's values, they are the author's again.
    assert.deepEqual(edit(["title", "Scree note"], ["tone", "calm"]), { later: 3 });
    assert.deepEqual(s.model.retained, {});
    author("Fell note", "quiet");
    assert.deepEqual(s.model.values, { title: "Fell note", tone: "quiet" });
    // Reset gives back every field, one whose value the author has since taken included.
    assert.deepEqual(edit(["title", "Ridge note"]), { title: "Ridge note", later: 3 });
    author("Ridge note", "quiet");
    s.send(Message.Reset());
    assert.deepEqual(recorded(), {});
    assert.deepEqual(s.model.retained, {});
    author("Scree note", "quiet");
    assert.deepEqual(s.model.values, { title: "Scree note", tone: "quiet" });
  }));

test("a field put back to the author's value after another was sent stays the user's", () => {
  const author = (s, title, tone) => {
    s.props((current) => ({
      ...current,
      children: parseChildren(`
        <aside><input name="title" value="${title}"><input name="tone" value="${tone}"></aside>
        <lf-playground-output>Build it.</lf-playground-output>`),
    }));
    s.send(Message.ReadTune());
  };
  const edit = (s, name, value) => {
    s.send(Message.Edited({ name, value }));
    settleKept(s);
  };
  const recorded = (s) => {
    s.resolve(command(s, "PlaygroundPause"), Message.Ended());
    return command(s, "leaf/RecordAction").args.detail.values;
  };
  const sent = (title, tone) => ({
    choose: { values: { title, tone }, changed: [], instruction: "Build it." },
  });
  // The page then writes in what was sent, whether the record holds the change by then or
  // still waits for the pause.
  story(
    verbs({ ...sent("Ridge note", "quiet"), tune: { title: "Ridge note" } }),
    (s) => {
      edit(s, "title", "Field note");
      author(s, "Ridge note", "quiet");
      assert.deepEqual(s.model.values, { title: "Field note", tone: "quiet" });
    },
  );
  story(
    verbs({ ...sent("Ridge note", "quiet"), tune: { title: "Ridge note" } }),
    (s) => {
      edit(s, "title", "Field note");
      assert.deepEqual(recorded(s), { title: "Field note" });
    },
  );
  // A field they left alone follows the author, however it differs from what was sent.
  story(verbs(sent("Field note", "quiet")), (s) => {
    author(s, "Scree note", "quiet");
    edit(s, "tone", "bold");
    assert.deepEqual(recorded(s), { tone: "bold" });
  });
});

test("explore mode refreshes untouched field defaults and drops removed select options on revision", () =>
  Effect.gen(function* () {
    const fields = (title, tone, note) =>
      parseChildren(`
      <aside>
        <input name="title" value="${title}">
        <select name="tone">
          <option value="quiet" selected>Quiet</option>
          <option value="${tone}">${tone}</option>
        </select>
        <input name="note" value="${note}">
      </aside>
    `);
    const s = yield* Story.make(Playground, {
      ...props(undefined, fields("Field note", "bold", "Keep me")),
      attrs: { id: "settings", explore: "" },
    });
    s.send(Message.Edited({ name: "tone", value: "bold" }));
    settleKept(s);
    s.send(Message.Edited({ name: "note", value: "My note" }));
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
    const s = yield* Story.make(Playground, {
      ...props(
        verbs(),
        parseChildren(`
          <aside>
            <input name="title" value="Field note">
            <input name="tone" value="quiet">
          </aside>
          <lf-playground-preset id="loud" label="Loud">
            <lf-playground-setting for="tone" value="loud"></lf-playground-setting>
          </lf-playground-preset>
        `),
      ),
      attrs: { id: "settings", explore: "" },
    });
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
    const edit = (value) => Message.Edited({ name: "title", value });
    assert.deepEqual(keptAfter(edit("Ridge note")), { title: "Ridge note" });
    assert.deepEqual(keptAfter(Message.PressedPreset({ index: 0 })), {
      title: "Ridge note",
      tone: "loud",
    });
    assert.deepEqual(keptAfter(edit("Field note")), { tone: "loud" });
    assert.equal(keptAfter(Message.Reset()), undefined);
    assert.deepEqual(s.model.values, { title: "Field note", tone: "quiet" });
    assert.ok(!names(s).includes("leaf/RecordAction"));
    settle(s);
  }).pipe(Effect.scoped, Effect.runSync));

for (const explore of [true, false])
  test(`a Scene control keeps what the user set, and none of it is recorded, ${explore ? "in an explorer" : "in a playground that sends"}`, () =>
    Effect.gen(function* () {
      const children = (zoom) =>
        parseChildren(`
          <form method="dialog">
            <select name="theme"><option>light</option><option>dark</option></select>
            <input type="number" name="zoom" value="${zoom}">
            <input name="gone" value="">
          </form>
          <aside><input name="title" value="Field note"></aside>
          <lf-playground-output>Build it.</lf-playground-output>
        `);
      const s = yield* Story.make(Playground, {
        ...props(verbs(), children("100")),
        attrs: { id: "settings", ...(explore && { explore: "" }) },
        kept: { unsent: { "scene:theme": "dark", "scene:retired": "Words" } },
      });
      assert.deepEqual(s.model.localValues, { theme: "dark" });
      assert.deepEqual(s.model.pending, {});
      s.send(Message.EditedLocal({ name: "zoom", value: 50 }));
      const unsent = { "scene:theme": "dark", "scene:zoom": 50 };
      assert.deepEqual(command(s, "leaf/Kept.set").args.value, unsent);
      settleKept(s);
      s.props((current) => ({ ...current, kept: { unsent } }));
      s.send(Message.ReadTune());
      s.send(Message.Ended());
      s.send(Message.Reset());
      assert.ok(!names(s).includes("leaf/RecordAction"));
      assert.deepEqual(s.model.localValues, { theme: "dark", zoom: 50 });
      // The author writes the zoom the user set, so it is the author's from here on.
      s.props((current) => ({ ...current, children: children("50") }));
      s.send(Message.ReadTune());
      assert.deepEqual(command(s, "leaf/Kept.set").args.value, {
        "scene:theme": "dark",
      });
      settle(s);
    }).pipe(Effect.scoped, Effect.runSync));

for (const explore of [true, false])
  test(`kept edits return to the fields that still take them ${explore ? "in an explorer" : "in a playground that sends"}`, () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Playground, {
        ...props(
          verbs(),
          parseChildren(`
            <aside>
              <input name="title" value="Revised note">
              <select name="tone"><option>calm</option><option>quiet</option></select>
              <input name="size" value="8">
            </aside>
            <lf-playground-output>Build it.</lf-playground-output>
          `),
        ),
        attrs: { id: "settings", ...(explore && { explore: "" }) },
        kept: { unsent: { title: "Ridge note", tone: "bold", renamed: "Words" } },
      });
      assert.deepEqual(s.model.values, {
        title: "Ridge note",
        tone: "calm",
        size: "8",
      });
      settle(s);
    }).pipe(Effect.scoped, Effect.runSync));
