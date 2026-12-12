/* An agent's message holding HTML prepares once for each wording, from its rendered
   Markdown, into immutable `SourceNode`s and an inert `sourceBox`, and adoption owns
   its scope's Source index and closed-thread element metadata (`records/thread/messages.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  outputProducer,
  readWidgetOutput,
  sourceNodeById,
} from "/runtime/state/widget-output.js";
import {
  authoredChange,
  prepareAuthoredMessage,
} from "/runtime/records/thread/messages.js";
import { messageHolding } from "/runtime/records/thread/selectors.js";

function widgetModule(t, tag, url) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith(`/widgets/${tag}.js`)) return { url, shortCircuit: true };
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
}

test("overlapping message reads share parsed preparation and keep identity checks", async () => {
  adoptRegistry({
    $layer: { generation: "message-preparation" },
    "lf-message-preparation": {},
  });
  const message = {
    id: "prepared-message",
    text: '<lf-message-preparation id="prepared-widget">Original words</lf-message-preparation>',
  };
  const first = await prepareAuthoredMessage(message, "prepared-thread");
  const overlap = await prepareAuthoredMessage(message, "prepared-thread");
  assert.equal(overlap, first);
  assert.equal(first.body.text.trim(), "Original words");
  assert.equal(first.indexToken, null);
  authoredChange([{ message, prepared: first }]).commit();
  assert.notEqual(first.indexToken, null);
  assert.equal(
    first.sourceBox.querySelector("#prepared-widget")?.textContent,
    "Original words",
  );
  await assert.rejects(
    () => prepareAuthoredMessage(message, "another-thread"),
    /changed its document identity/,
  );
  authoredChange([{ message, prepared: null }]).commit();
  assert.equal(first.indexToken, null);
});

test("adopting an edit's wording retires old widgets, keeps new index, and handles A -> B -> A and overtaken preparations", async () => {
  adoptRegistry({
    $layer: { generation: "edited-message" },
    "lf-options": {},
    "lf-option": {},
  });
  const choice = (id, label) =>
    `<lf-options id="${id}"><lf-option id="${id}-a">${label}</lf-option></lf-options>`;
  const message = { id: "edited-message" };
  const sentText = `Pick:\n\n${choice("edited-first", "First")}`;
  const sent = await prepareAuthoredMessage(
    { ...message, text: sentText },
    "edited-thread",
  );
  authoredChange([{ message, prepared: sent }]).commit();
  assert.equal(messageHolding("edited-first-a")?.message, "edited-message");
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));

  // Overtaken preparation: never adopted and does not clobber A's index.
  const overtaken = await prepareAuthoredMessage(
    {
      ...message,
      text: `Never adopted:\n\n${choice("edited-overtaken", "Overtaken")}`,
    },
    "edited-thread",
  );
  assert.equal(overtaken.indexToken, null);
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));
  assert.equal(sourceNodeById(readAtom, "edited-overtaken", sent.scope), undefined);

  const rewritten = await prepareAuthoredMessage(
    { ...message, text: `Pick again:\n\n${choice("edited-second", "Second")}` },
    "edited-thread",
  );
  assert.notEqual(rewritten, sent);
  assert.equal(rewritten.body.text, "Pick again: Second");
  // Preparation of B does not clobber A before commit.
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));
  assert.equal(
    await prepareAuthoredMessage({ ...message, text: sentText }, "edited-thread"),
    sent,
  );
  const edit = authoredChange([{ message, prepared: rewritten }]);
  assert.deepEqual(edit.retired, ["edited-first", "edited-first-a"]);
  assert.equal(messageHolding("edited-first-a")?.message, "edited-message");
  edit.commit();
  assert.equal(messageHolding("edited-first-a"), null);
  assert.equal(messageHolding("edited-second-a")?.message, "edited-message");
  // B's source index survives A's retirement under the same message scope.
  assert.ok(sourceNodeById(readAtom, "edited-second", rewritten.scope));
  assert.equal(sourceNodeById(readAtom, "edited-first", rewritten.scope), undefined);
  assert.deepEqual(authoredChange([{ message, prepared: rewritten }]).retired, []);

  // Reverting B -> A reactivates A's source index cleanly.
  const reverted = await prepareAuthoredMessage(
    { ...message, text: sentText },
    "edited-thread",
  );
  assert.equal(reverted, sent);
  authoredChange([{ message, prepared: reverted }]).commit();
  assert.notEqual(reverted.indexToken, null);
  assert.equal(
    reverted.sourceBox.querySelector("#edited-first-a")?.textContent,
    "First",
  );
  assert.ok(sourceNodeById(readAtom, "edited-first", reverted.scope));

  const withdrawn = authoredChange([{ message, prepared: null }]);
  assert.deepEqual(withdrawn.retired, ["edited-first", "edited-first-a"]);
  withdrawn.commit();
  assert.equal(messageHolding("edited-first-a"), null);
  assert.equal(sourceNodeById(readAtom, "edited-first", reverted.scope), undefined);
});

test("a message's words part its blocks, as the page reading does", async () => {
  adoptRegistry({
    $layer: { generation: "message-words" },
    "lf-options": {},
    "lf-option": {},
  });
  const prepared = await prepareAuthoredMessage(
    {
      id: "worded-message",
      text:
        'Pick one:\n\n<lf-options id="worded-choice">' +
        '<lf-option id="worded-now"><strong>Open it now</strong></lf-option>' +
        '<lf-option id="worded-hold"><strong>Hold</strong> <em>it</em></lf-option>' +
        "</lf-options>",
    },
    "worded-thread",
  );
  assert.equal(prepared.body.text, "Pick one: Open it now Hold it");
});

test("distinct drawings of a message producer own independent outputs without clobbering each other", () => {
  const firstScope = { kind: "message", thread: "t1", message: "m1", drawing: "1" };
  const secondScope = { kind: "message", thread: "t1", message: "m1", drawing: "2" };
  const produce = (/** @type {any} */ scope) => {
    const standing = Scope.makeUnsafe();
    const publish = Effect.runSync(
      outputProducer({ id: "shared-producer", tag: "lf-producer", scope }).pipe(
        Scope.provide(standing),
      ),
    );
    return {
      publish,
      release: () => Effect.runSync(Scope.close(standing, Exit.void)),
    };
  };
  const first = produce(firstScope);
  const second = produce(secondScope);
  first.publish({ rows: [1, 2] });
  second.publish({ rows: [1, 2, 3] });
  assert.deepEqual(readWidgetOutput(readAtom, firstScope, "shared-producer")?.outputs, {
    rows: [1, 2],
  });
  assert.deepEqual(
    readWidgetOutput(readAtom, secondScope, "shared-producer")?.outputs,
    {
      rows: [1, 2, 3],
    },
  );
  // Unmounting the second drawing clears only its own output; the first stays live.
  second.release();
  assert.equal(readWidgetOutput(readAtom, secondScope, "shared-producer"), null);
  assert.deepEqual(readWidgetOutput(readAtom, firstScope, "shared-producer")?.outputs, {
    rows: [1, 2],
  });
  first.release();
  assert.equal(readWidgetOutput(readAtom, firstScope, "shared-producer"), null);
});

test("one failing widget module does not reject message preparation; Seat isolates the failure", async (t) => {
  const initializer = `data:text/javascript,${encodeURIComponent(
    'throw new Error("message initializer failed");',
  )}`;
  adoptRegistry({
    $layer: { generation: "failed-message-preparation" },
    "lf-message-failure": {},
    $modules: { "lf-message-failure": "widgets/lf-message-failure.js" },
  });
  widgetModule(t, "lf-message-failure", initializer);
  const message = {
    id: "failed-prepared-message",
    text: '<lf-message-failure id="failed-prepared-widget"><p>Authored fallback</p></lf-message-failure>',
  };
  const prepared = await prepareAuthoredMessage(message, "failed-prepared-thread");
  assert.equal(prepared.body.text.trim(), "Authored fallback");
});
