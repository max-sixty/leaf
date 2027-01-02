/* What Undo says it took back for a widget's action: the words its widget gave it, else
   the widget's own name (records/undo.js, `said`); and that the folded icon's peek leaves
   that notice out, since the widget shows what its own undo took back beside it
   (panel/field.js, `SHOWN_FOLDED`). */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { annotationsHiddenAtom } from "/runtime/annotations/annotation-layer.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { noticeReadingAtom } from "/runtime/transport/notifications.js";
import { Layer } from "/vendor/effect-ui.js";
import { makeUndo, UndoKeys, undoLayer } from "/runtime/records/undo.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { createMenu } from "/runtime/panel/menu.js";
import { passing } from "/runtime/panel/field.js";
import { acts, answering } from "./acts.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";
import { settled } from "./timing.mjs";
import { servedState, servedThread } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import "./first-answer.mjs";

const boot = useBoot();
const { panelStore, standingPanel } = panelFixtures(boot);

const event = {
  kind: "action",
  widget: "detail",
  verb: "set",
  detail: { value: "7" },
  revision: 1,
  attempt: "set-detail",
  id: "e1",
  seq: 1,
  ts: "2026-11-27T00:00:00Z",
};

// A widget's own Undo of `event`: `withdraw` with its default `about`.
const undone = async (event, taken) => {
  applicationState.identify(1);
  const { withdraw } = answering(
    makeUndo,
    { post: () => Promise.resolve({}) },
    boot.context,
  );
  applicationState.adopt(
    servedState({
      taken,
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: { basis: { through_seq: 1 }, undo: [{ event, newest: true }] },
        },
      },
    }),
  );
  await withdraw(event);
  return readAtom(noticeReadingAtom);
};

test("Undo says in a few words what the widget called an action, else what it changed", async () => {
  assert.match(String((await undone(event, 1)).message), /^Undone: changed a widget /);
  assert.match(
    String((await undone({ ...event, summary: "Set the level to 7" }, 2)).message),
    /^Undone: Set the level to 7 /,
  );
  const instruction = `Set the level to 7.\n\n${"Then show the test. ".repeat(20)}`;
  const { message } = await undone({ ...event, summary: instruction }, 3);
  assert.match(String(message), /^Undone: Set the level to 7\. Then show .{0,40}… /);
});

test("the folded icon's peek stays silent over a widget's own undo", async () => {
  assert.equal((await undone(event, 1)).visible, true);
  assert.equal(passing(), null);
});

test("Undo quotes no comment in the menu, command reference, or notice while annotations are hidden", async (t) => {
  const PRIVATE = "Rowan cannot take more hours";
  const comment = {
    kind: "comment",
    author: "user",
    id: "c-private",
    seq: 1,
    attempt: "att-private",
    revision: 1,
    anchor: { element: "cost", quote: "The store costs 6,400 a month" },
    text: PRIVATE,
    ts: "2026-11-27T00:00:00Z",
  };
  applicationState.identify(1);
  const answers = {
    post: () => {
      applicationState.adopt(
        servedState({
          taken: 11,
          events: [
            comment,
            {
              kind: "undo",
              author: "user",
              id: "u-private",
              seq: 2,
              revision: 1,
              undoes: comment.id,
              ts: "2026-11-27T00:01:00Z",
            },
          ],
          browser: {
            basis: { through_seq: 2 },
            views: { 1: { basis: { through_seq: 2 }, undo: [] } },
          },
        }),
      );
      return Promise.resolve({ id: "u-private" });
    },
  };
  const { withdraw } = answering(makeUndo, answers, boot.context);
  applicationState.adopt(
    servedState({
      taken: 10,
      events: [comment],
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: {
            basis: { through_seq: 1 },
            undo: [{ event: comment, newest: true }],
            thread: { threads: [servedThread([comment])] },
          },
        },
      },
    }),
  );
  await hostKeyboard(
    t,
    UndoKeys,
    undoLayer.pipe(Layer.provide(acts(answers, boot.context))),
    undefined,
    boot.context,
  );
  await standingPanel();
  const menu = createMenu(panelStore());
  t.after(() => {
    documentRuntime.registry.set(annotationsHiddenAtom, false);
    applicationState.adopt(servedState({ taken: 12 }));
  });

  const undoMenuRow = () =>
    menu.menu(readAtom).rows.find((row) => row.key === "command:history.undo");
  const undoCommands = () =>
    keyReading(readAtom).reading.commands.filter(
      ({ at, title }) => at.command === "history.undo" || /undo/i.test(title),
    );

  // Visible annotations: menu and command reference quote the private comment.
  documentRuntime.registry.set(annotationsHiddenAtom, false);
  await settled();
  assert.equal(undoMenuRow()?.label, "Undo");
  assert.match(String(undoMenuRow()?.note), new RegExp(`commented “${PRIVATE}”`));
  assert.ok(undoCommands().some(({ description }) => description.includes(PRIVATE)));

  // Hidden annotations (`g H`): menu, command reference, and undo notice omit the comment text.
  documentRuntime.registry.set(annotationsHiddenAtom, true);
  await settled();
  assert.equal(undoMenuRow()?.label, "Undo");
  assert.equal(undoMenuRow()?.note ?? "", "");
  assert.equal(
    menu.menu(readAtom).rows.some((row) => JSON.stringify(row).includes(PRIVATE)),
    false,
  );
  assert.ok(undoCommands().length > 0);
  for (const cmd of undoCommands()) {
    assert.equal(cmd.title.includes(PRIVATE), false);
    assert.equal(cmd.description.includes(PRIVATE), false);
  }
  await withdraw(comment, null);
  assert.equal(readAtom(noticeReadingAtom).message, "Undone");
});

test("Undo's notice goes at once when the user does something newer", async () => {
  await undone(event, 20);
  const says = () => String(readAtom(noticeReadingAtom).message);
  const serve = async (taken, events, undo) => {
    const basis = { through_seq: events.length };
    const views = { 1: { basis, undo } };
    applicationState.adopt(servedState({ taken, events, browser: { basis, views } }));
    await settled();
  };
  const picked = { ...event, author: "user" };
  const withdrawn = { kind: "undo", undoes: "e1", id: "e2", seq: 2, author: "user" };
  await serve(21, [picked, withdrawn], []);
  assert.match(says(), /^Undone: /);

  const again = { ...picked, id: "e3", seq: 3, attempt: "set-again" };
  await serve(22, [picked, withdrawn, again], [{ event: again, newest: true }]);
  assert.equal(says(), "");
});
