/* The interaction log's backlog while the server refuses it: 512 records, from which
   repeated observations such as pointer moves go first, and its opt-out on read-only
   documents whose server discards interaction batches. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import { UserInputs } from "/runtime/dom/user-inputs.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { Layer } from "/vendor/effect-ui.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

let log;
let refusing;
let refusals;
let accepted;

function startLog(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  refusing = true;
  refusals = 0;
  accepted = [];
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    if (refusing) {
      refusals += 1;
      return new Response(null, { status: 503 });
    }
    accepted.push(...JSON.parse(body).entries);
    return new Response(null, { status: 204 });
  });
  t.after(
    provideDocumentLayer(
      document,
      InteractionLog.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(DocumentConfig, readDocumentConfig(document)),
            UserInputs.layer,
          ),
        ),
      ),
    ),
  );
  log = getService(InteractionLog);
}

/** Run the log's own delays until `reached`. */
async function until(t, reached) {
  for (let tick = 0; !reached() && tick < 100; tick += 1) {
    t.mock.timers.tick(250);
    await setImmediate();
  }
  assert.ok(reached(), "interaction log never reached the expected state");
}

test("a stalled log keeps the user's click and sheds the moves around it", async (t) => {
  startLog(t);
  log.record("click", { n: 0 });
  await until(t, () => refusals > 0);
  for (let n = 0; n < 1200; n += 1) log.record("pointermove", { n });
  log.record("click", { n: 1 });
  refusing = false;
  await until(t, () => accepted.some(({ type, n }) => type === "click" && n === 1));

  assert.deepEqual(
    accepted.filter(({ type }) => type === "click").map(({ n }) => n),
    [0, 1],
  );
  const moves = accepted.filter(({ type }) => type === "pointermove");
  assert.ok(moves.length > 0 && moves.length < 512, String(moves.length));
  // The gap in the sequence tells a reader that records are missing.
  const sequences = accepted.map(({ sequence }) => sequence);
  assert.ok(sequences.some((at, i) => i > 0 && at - sequences[i - 1] > 1));
});

test("a stalled log full of clicks drops its oldest click before it takes a move", async (t) => {
  startLog(t);
  log.record("click", { n: -1 });
  await until(t, () => refusals > 0);
  for (let n = 0; n < 600; n += 1) log.record("click", { n });
  for (let n = 0; n < 100; n += 1) log.record("pointermove", { n });
  refusing = false;
  await until(t, () => accepted.some(({ type, n }) => type === "click" && n === 599));

  assert.deepEqual(
    accepted.map(({ type, n }) => [type, n]),
    Array.from({ length: 512 }, (_, i) => ["click", 88 + i]),
  );
});

test("a document whose server marks the interaction log off posts nothing", async (t) => {
  const served = document.createElement("script");
  Object.assign(served.dataset, {
    lfRuntime: "",
    lfServer: "",
    lfInteractionLog: "off",
  });
  document.head.append(served);
  t.after(() => served.remove());
  startLog(t);
  log.record("click", { n: 0 });
  document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  window.dispatchEvent(new Event("pagehide"));
  t.mock.timers.tick(250);
  await setImmediate();
  assert.equal(refusals, 0);
});
