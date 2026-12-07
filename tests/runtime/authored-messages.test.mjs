/* An agent's message holding HTML prepares once for each wording, from its rendered
   Markdown, before joining any thread surface, and adoption owns the live AuthoredTree
   and its scope's Source index (`records/thread/messages.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { loadMarkdown } from "/runtime/lib/markdown.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { sourceNodeById } from "/runtime/state/widget-output.js";
import {
  islandChange,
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
  assert.equal(await loadMarkdown(), true);
  const message = {
    id: "prepared-message",
    text: '<lf-message-preparation id="prepared-widget">Original words</lf-message-preparation>',
  };
  const first = await prepareAuthoredMessage(message, "prepared-thread");
  const overlap = await prepareAuthoredMessage(message, "prepared-thread");
  assert.equal(overlap, first);
  assert.equal(first.body.text.trim(), "Original words");
  assert.equal(first.tree, null);
  islandChange([{ message, prepared: first }]).commit();
  assert.notEqual(first.tree, null);
  assert.equal(
    first.container.querySelector("#prepared-widget")?.textContent,
    "Original words",
  );
  await assert.rejects(
    () => prepareAuthoredMessage(message, "another-thread"),
    /changed its document identity/,
  );
  islandChange([{ message, prepared: null }]).commit();
  assert.equal(first.tree, null);
});

test("adopting an edit's island retires old widgets, keeps new index, and handles A -> B -> A and overtaken preparations", async () => {
  adoptRegistry({
    $layer: { generation: "edited-message" },
    "lf-options": {},
    "lf-option": {},
  });
  assert.equal(await loadMarkdown(), true);
  const choice = (id, label) =>
    `<lf-options id="${id}"><lf-option id="${id}-a">${label}</lf-option></lf-options>`;
  const message = { id: "edited-message" };
  const sentText = `Pick:\n\n${choice("edited-first", "First")}`;
  const sent = await prepareAuthoredMessage(
    { ...message, text: sentText },
    "edited-thread",
  );
  islandChange([{ message, prepared: sent }]).commit();
  assert.equal(messageHolding("edited-first-a")?.message, "edited-message");
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));

  // Overtaken preparation: never adopted, leaks no live tree and does not clobber A's index.
  const overtaken = await prepareAuthoredMessage(
    {
      ...message,
      text: `Never adopted:\n\n${choice("edited-overtaken", "Overtaken")}`,
    },
    "edited-thread",
  );
  assert.equal(overtaken.tree, null);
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
  const edit = islandChange([{ message, prepared: rewritten }]);
  assert.deepEqual(edit.retired, ["edited-first", "edited-first-a"]);
  assert.equal(messageHolding("edited-first-a")?.message, "edited-message");
  edit.commit();
  assert.equal(messageHolding("edited-first-a"), null);
  assert.equal(messageHolding("edited-second-a")?.message, "edited-message");
  // B's source index survives A's retirement under the same message scope.
  assert.ok(sourceNodeById(readAtom, "edited-second", rewritten.scope));
  assert.equal(sourceNodeById(readAtom, "edited-first", rewritten.scope), undefined);
  assert.deepEqual(islandChange([{ message, prepared: rewritten }]).retired, []);

  // Reverting B -> A remounts A's AuthoredTree fresh (never blank).
  const reverted = await prepareAuthoredMessage(
    { ...message, text: sentText },
    "edited-thread",
  );
  assert.equal(reverted, sent);
  islandChange([{ message, prepared: reverted }]).commit();
  assert.notEqual(reverted.tree, null);
  assert.equal(
    reverted.container.querySelector("#edited-first-a")?.textContent,
    "First",
  );
  assert.ok(sourceNodeById(readAtom, "edited-first", reverted.scope));

  const withdrawn = islandChange([{ message, prepared: null }]);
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
  assert.equal(await loadMarkdown(), true);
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

test("a drawing that doesn't hold a message's widgets drops only a question's group", async () => {
  adoptRegistry({
    $layer: { generation: "message-held-elsewhere" },
    "lf-options": { awaits: { value: "choose" } },
    "lf-option": {},
    "lf-chart": {},
    "lf-group": { "reading-role": "group" },
  });
  assert.equal(await loadMarkdown(), true);
  const prepared = await prepareAuthoredMessage(
    {
      id: "held-message",
      text:
        '<figure id="held-latency">' +
        '<lf-chart id="held-chart"></lf-chart>' +
        '<figcaption id="held-latency-caption">Latency by day</figcaption></figure>\n\n' +
        '<lf-group id="held-ask" label="Roll back now?">' +
        '<h3 id="held-ask-h">Roll back now?</h3>' +
        '<lf-options id="held-choice"><lf-option id="held-yes">Yes</lf-option>' +
        "</lf-options></lf-group>",
    },
    "held-thread",
  );
  const drawn = document.createElement("div");
  drawn.innerHTML = prepared.body.heldElsewhere;
  assert.equal(drawn.querySelector("figure figcaption")?.textContent, "Latency by day");
  assert.equal(drawn.querySelector("lf-chart, lf-options, [id]"), null);
  assert.equal(drawn.textContent.includes("Roll back now?"), false);
});

test("a drawing that doesn't hold a message's widgets keeps a group that asks nothing", async () => {
  adoptRegistry({
    $layer: { generation: "message-group-kept" },
    "lf-group": { "reading-role": "group" },
  });
  assert.equal(await loadMarkdown(), true);
  const prepared = await prepareAuthoredMessage(
    {
      id: "kept-message",
      text: 'Intro.\n\n<lf-group id="kept-evidence" label="Evidence">\n<h3>Evidence</h3>\n<p>Two runs agree.</p>\n</lf-group>',
    },
    "kept-thread",
  );
  const drawn = document.createElement("div");
  drawn.innerHTML = prepared.body.heldElsewhere;
  assert.deepEqual(
    [...drawn.querySelectorAll("h3")].map((h) => h.textContent),
    ["Evidence"],
  );
  assert.equal(drawn.querySelector("p:last-child")?.textContent, "Two runs agree.");
  assert.equal(drawn.querySelector("lf-group, [id]"), null);
  assert.equal(prepared.body.text, "Intro. Evidence Two runs agree.");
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
  assert.equal(await loadMarkdown(), true);
  const message = {
    id: "failed-prepared-message",
    text: '<lf-message-failure id="failed-prepared-widget"><p>Authored fallback</p></lf-message-failure>',
  };
  const prepared = await prepareAuthoredMessage(message, "failed-prepared-thread");
  assert.equal(prepared.body.text.trim(), "Authored fallback");
});
