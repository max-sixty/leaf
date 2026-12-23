/* An agent's message holding HTML prepares once for each wording, from its rendered
   Markdown, into immutable `SourceNode`s and an inert `sourceBox`, and adoption owns
   its scope's Source index and closed-thread element metadata (`records/thread/messages.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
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

test("overlapping message reads share parsed preparation and keep identity checks", () => {
  adoptRegistry({
    $layer: { identity: "message-preparation" },
    "lf-message-preparation": {},
  });
  const message = {
    id: "prepared-message",
    text: '<lf-message-preparation id="prepared-widget">Original words</lf-message-preparation>',
  };
  const first = prepareAuthoredMessage(message, "prepared-thread");
  const overlap = prepareAuthoredMessage(message, "prepared-thread");
  assert.equal(overlap, first);
  assert.equal(first.body.text.trim(), "Original words");
  assert.equal(first.indexToken, null);
  authoredChange([{ message, prepared: first }]).commit();
  assert.notEqual(first.indexToken, null);
  assert.equal(
    first.sourceBox.querySelector("#prepared-widget")?.textContent,
    "Original words",
  );
  assert.throws(
    () => prepareAuthoredMessage(message, "another-thread"),
    /changed its document identity/,
  );
  authoredChange([{ message, prepared: null }]).commit();
  assert.equal(first.indexToken, null);
});

test("adopting an edit's wording retires old widgets, keeps new index, and handles A -> B -> A and overtaken preparations", () => {
  adoptRegistry({
    $layer: { identity: "edited-message" },
    "lf-options": {},
    "lf-option": {},
  });
  const choice = (id, label) =>
    `<lf-options id="${id}"><lf-option id="${id}-a">${label}</lf-option></lf-options>`;
  const message = { id: "edited-message" };
  const sentText = `Pick:\n\n${choice("edited-first", "First")}`;
  const sent = prepareAuthoredMessage({ ...message, text: sentText }, "edited-thread");
  authoredChange([{ message, prepared: sent }]).commit();
  assert.equal(messageHolding("edited-first-a")?.message, "edited-message");
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));

  // Overtaken preparation: never adopted and does not clobber A's index.
  const overtaken = prepareAuthoredMessage(
    {
      ...message,
      text: `Never adopted:\n\n${choice("edited-overtaken", "Overtaken")}`,
    },
    "edited-thread",
  );
  assert.equal(overtaken.indexToken, null);
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));
  assert.equal(sourceNodeById(readAtom, "edited-overtaken", sent.scope), undefined);

  const rewritten = prepareAuthoredMessage(
    { ...message, text: `Pick again:\n\n${choice("edited-second", "Second")}` },
    "edited-thread",
  );
  assert.notEqual(rewritten, sent);
  assert.equal(rewritten.body.text, "Pick again: Second");
  // Preparation of B does not clobber A before commit.
  assert.ok(sourceNodeById(readAtom, "edited-first", sent.scope));
  assert.equal(
    prepareAuthoredMessage({ ...message, text: sentText }, "edited-thread"),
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
  const reverted = prepareAuthoredMessage(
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

test("a message's words part its blocks, as the page reading does", () => {
  adoptRegistry({
    $layer: { identity: "message-words" },
    "lf-options": {},
    "lf-option": {},
  });
  const prepared = prepareAuthoredMessage(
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

test("a message draws its HTML, a drawing's SVG and the registry's widgets, and the words of the rest", () => {
  adoptRegistry({
    $layer: { identity: "drawn-message" },
    "lf-options": {
      attributes: {
        properties: { multiple: { type: "boolean" }, for: { type: "string" } },
      },
    },
  });
  const drawn = (text) =>
    prepareAuthoredMessage({ id: `drawn:${text}`, text }, "drawn-thread").sourceBox
      .innerHTML;
  for (const [text, shown] of [
    // An id may be any word, though `document` and a form have a `title` of their own.
    [
      '<lf-options id="title" for="plan" multiple across onclick="go()">One</lf-options>',
      '<lf-options id="title" for="plan" multiple="">One</lf-options>',
    ],
    ['<h3 id="title">Plan</h3>', '<h3 id="title">Plan</h3>'],
    ['<input id="method">', '<input id="method">'],
    ['<lf-unknown at="1">there</lf-unknown>', "there"],
    [
      '<svg role="img"><title>Load</title><path d="M0 0h9"></path></svg>',
      '<svg role="img"><title>Load</title><path d="M0 0h9"></path></svg>',
    ],
    // A style reaches the page around the message.
    [
      '<svg><path d="M0 0h9" style="fill: red"></path><style>p { color: red }</style></svg>',
      '<svg><path d="M0 0h9"></path></svg>',
    ],
    ['<button onclick="go()">Go</button>', "<button>Go</button>"],
    ['<a href="javascript:go()">Go</a>', "<a>Go</a>"],
    ["<script>go()</script>Said", "Said"],
    // A form's fields are its properties, which Leaf's walk of the message reads.
    ['<form><input name="parentNode"></form>', "<form><input></form>"],
    ['<form><input id="parentNode"></form>', "<form><input></form>"],
  ])
    assert.equal(drawn(`<div>${text}</div>`), `<div>${shown}</div>`);
});
