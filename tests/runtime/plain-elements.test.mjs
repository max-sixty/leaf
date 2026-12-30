/* Plain custom elements declared in packages (`lf-verdict`, `lf-select`, `lf-chosen`,
   `lf-level`, `lf-plain-worker`) running on Leaf's single-tree Seat backed by live server
   `foldPage`: recording once, operating inside agent replies, propagating outputs through
   `WidgetOutput`, unwinding optimistic predictions on refusal, suppressing spurious emits
   on clamped sets, and drawing agent reports in force. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { CommandDispatch } from "/runtime/records/app-services.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { mountTree } from "./mount-tree.mjs";
import { createProjectedPage, settleProjection } from "./served-projection.mjs";
import { defineTestWidget } from "./test-widgets.mjs";

const readJson = (relative) =>
  JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8"));

const DOCS_VERDICT_REG = readJson("../../docs/verdict/registry.json");
const FIXTURE_VERDICT_REG = readJson("../fixtures/packages/verdict/registry.json");
const CONTROLS_REG = readJson("../fixtures/packages/controls/registry.json");
const WORKER_REG = {
  "lf-plain-worker": {
    description: "A worker, which says what its agent last reported.",
    attributes: {
      properties: { state: { enum: ["idle", "working"] } },
      required: ["id", "state"],
    },
    content: "empty",
    verbs: {
      state: {
        writer: "agent",
        unit: "widget",
        text: true,
        record: { kind: "value", attr: "state" },
      },
    },
  },
};

/** Wire `CommandDispatch` to a local handler for `recordWidgetAction` and return a restore fn. */
function withRecordDispatch(t, onRecord) {
  const restore = provideDocumentLayer(
    document,
    Layer.succeed(CommandDispatch, {
      recordWidgetAction: onRecord,
      takeBackWidgetAction: () => {},
    }),
  );
  t.after(restore);
}

test("the docs lf-verdict example records an authored answer once and records a changed answer", async (t) => {
  const html =
    '<main><lf-group id="release" label="Ship 4.2 today?">' +
    '<lf-verdict id="verdict" verdict="ship"></lf-verdict></lf-group></main>';
  const page = createProjectedPage({ declarations: DOCS_VERDICT_REG, html });
  const { default: DocsVerdict } =
    await import("../../docs/verdict/widgets/lf-verdict.js");
  defineTestWidget("lf-verdict", DocsVerdict);

  const recorded = [];
  withRecordDispatch(t, (target, payload) => {
    recorded.push([target.id, payload.verb, payload.detail.value]);
    page.action(target.id, payload.verb, payload.detail);
    page.adopt();
  });

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  page.adopt();
  await settleProjection();

  const ship = host.querySelector('#verdict [data-lf-part="choice:ship"]');
  const hold = host.querySelector('#verdict [data-lf-part="choice:hold"]');
  assert.equal(ship?.getAttribute("aria-pressed"), "true");
  assert.equal(hold?.getAttribute("aria-pressed"), "false");

  // Authored default is not yet logged (`undoable: false`): first click records "ship".
  ship.click();
  await settleProjection();
  assert.equal(ship.getAttribute("aria-pressed"), "true");
  assert.deepEqual(recorded, [["verdict", "decide", "ship"]]);

  // Once recorded (`undoable: true`), clicking the same choice again records nothing.
  ship.click();
  await settleProjection();
  assert.equal(ship.getAttribute("aria-pressed"), "true");
  assert.deepEqual(recorded, [["verdict", "decide", "ship"]]);

  // Clicking the other choice records "hold" and flips `aria-pressed`.
  hold.click();
  await settleProjection();
  assert.equal(hold.getAttribute("aria-pressed"), "true");
  assert.equal(ship.getAttribute("aria-pressed"), "false");
  assert.deepEqual(recorded, [
    ["verdict", "decide", "ship"],
    ["verdict", "decide", "hold"],
  ]);
});

test("a plain lf-verdict in an agent reply draws logged state and records user decisions", async (t) => {
  const page = createProjectedPage({
    declarations: FIXTURE_VERDICT_REG,
    html: '<main><p id="premise">The fix is ready.</p></main>',
  });
  const { default: Verdict } =
    await import("../fixtures/packages/verdict/widgets/lf-verdict.js");
  defineTestWidget("lf-verdict", Verdict);

  const root = page.comment("When should this ship?");
  const reply = page.reply(
    root.id,
    'Decide here.\n\n<lf-group id="reply-release" label="Ship 4.2 today?"><lf-verdict id="reply-verdict"></lf-verdict></lf-group>',
  );
  page.action("reply-verdict", "decide", { value: "hold" });

  const recorded = [];
  withRecordDispatch(t, (target, payload) => {
    recorded.push([target.id, payload.verb, payload.detail.value]);
    page.action(target.id, payload.verb, payload.detail);
    page.adopt();
  });

  page.adopt();
  const prepared = page.preparedMessage(reply.id);
  assert.ok(prepared);

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, prepared.sourceNodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  const hold = host.querySelector('#reply-verdict [data-lf-part="choice:hold"]');
  const ship = host.querySelector('#reply-verdict [data-lf-part="choice:ship"]');
  assert.equal(hold?.getAttribute("aria-pressed"), "true");
  assert.equal(ship?.getAttribute("aria-pressed"), "false");

  ship.click();
  await settleProjection();
  assert.equal(ship.getAttribute("aria-pressed"), "true");
  assert.equal(hold.getAttribute("aria-pressed"), "false");
  assert.deepEqual(recorded, [["reply-verdict", "decide", "ship"]]);
});

test("lf-select and lf-chosen reflect served state, ignore quoted samples, unwind on refusal, and project optimistically", async (t) => {
  const html =
    '<main><lf-group id="plan" label="Which plan?">' +
    '<lf-select id="plan-choice"><demo-select placeholder="Choose a plan">' +
    '<demo-option value="starter">Starter</demo-option>' +
    '<demo-option value="team">Team</demo-option>' +
    '<demo-option value="scale">Scale</demo-option></demo-select></lf-select></lf-group>' +
    '<lf-chosen id="plan-chosen" for="plan-choice"></lf-chosen>' +
    '<lf-sample id="quoted-plan" label="A quoted choice">' +
    '<lf-select id="quoted-choice" value="starter"><demo-select>' +
    '<demo-option value="starter">Starter</demo-option>' +
    '<demo-option value="team">Team</demo-option></demo-select></lf-select></lf-sample></main>';

  const page = createProjectedPage({ declarations: CONTROLS_REG, html });
  const [{ default: Select }, { default: Chosen }] = await Promise.all([
    import("../fixtures/packages/controls/widgets/lf-select.js"),
    import("../fixtures/packages/controls/widgets/lf-chosen.js"),
  ]);
  defineTestWidget("lf-select", Select);
  defineTestWidget("lf-chosen", Chosen);

  let mode = "accept";
  let pendingAttempt = null;
  const recorded = [];
  withRecordDispatch(t, (target, payload) => {
    const attempt = `attempt-select-000${recorded.length + 1}`;
    const event = {
      kind: "action",
      author: "user",
      revision: page.doc.revision,
      widget: target.id,
      verb: payload.verb,
      detail: payload.detail,
      attempt,
    };
    applicationState.enqueue(event);
    if (mode === "refuse") {
      applicationState.refuse(attempt);
      return;
    }
    if (mode === "hold") {
      pendingAttempt = { attempt, target, payload };
      return;
    }
    recorded.push([target.id, payload.detail.value]);
    page.action(target.id, payload.verb, payload.detail, { attempt });
    page.adopt();
  });

  page.action("plan-choice", "choose", { value: "scale" });
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  const selectEl = () => host.querySelector("#plan-choice demo-select");
  const quotedEl = () => host.querySelector("#quoted-choice demo-select");
  const chosenEl = () => host.querySelector("#plan-chosen");
  const pick = async (widgetId, value) => {
    const root = host.querySelector(`#${widgetId}`);
    root.querySelector('[role="combobox"]').click();
    await settleProjection();
    root.querySelector(`demo-option[value="${value}"]`).click();
    await settleProjection();
  };

  assert.equal(selectEl().value, "scale");
  assert.equal(chosenEl().textContent, "scale");

  // Authoritative update from server propagates to both select and lf-chosen.
  page.action("plan-choice", "choose", { value: "starter" });
  page.adopt();
  await settleProjection();
  assert.equal(selectEl().value, "starter");
  assert.equal(chosenEl().textContent, "starter");

  // Picking inside `<lf-sample>` (`readonly`) records nothing and stays on `"starter"`.
  await pick("quoted-choice", "team");
  assert.equal(quotedEl().value, "starter");
  assert.deepEqual(recorded, []);

  // Refused pick unwinds optimistic state back to `"starter"` across select and lf-chosen.
  mode = "refuse";
  await pick("plan-choice", "team");
  assert.equal(selectEl().value, "starter");
  assert.equal(quotedEl().value, "starter");
  assert.equal(chosenEl().textContent, "starter");
  assert.deepEqual(recorded, []);

  // In-flight pick projects optimistically into `lf-chosen`, then settles when admitted.
  mode = "hold";
  await pick("plan-choice", "team");
  assert.equal(chosenEl().textContent, "team");
  assert.equal(selectEl().value, "team");
  assert.ok(pendingAttempt);
  recorded.push([pendingAttempt.target.id, pendingAttempt.payload.detail.value]);
  page.action(
    pendingAttempt.target.id,
    pendingAttempt.payload.verb,
    pendingAttempt.payload.detail,
    { attempt: pendingAttempt.attempt },
  );
  page.adopt();
  await settleProjection();
  assert.equal(selectEl().value, "team");
  assert.equal(chosenEl().textContent, "team");
  assert.deepEqual(recorded, [["plan-choice", "team"]]);
});

test("lf-level clamps out-of-range logged state without emitting a spurious user action", async (t) => {
  const html =
    '<main><lf-level id="detail" label="Detail" min="0" max="10" value="3"></lf-level></main>';
  const page = createProjectedPage({ declarations: CONTROLS_REG, html });
  const { default: Level } =
    await import("../fixtures/packages/controls/widgets/lf-level.js");
  defineTestWidget("lf-level", Level);

  const recorded = [];
  withRecordDispatch(t, (target, payload) => {
    recorded.push(payload.detail.value);
    page.action(target.id, payload.verb, payload.detail);
    page.adopt();
  });

  const initial = page.action("detail", "set", { value: "70" });
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  const slider = () => host.querySelector('#detail input[type="range"]');
  assert.equal(slider().value, "10");
  assert.deepEqual(recorded, []);

  const stepTo = async (next) => {
    const input = slider();
    input.value = next;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    await settleProjection();
  };
  await stepTo("9");
  assert.deepEqual(recorded, ["9"]);
  assert.equal(slider().value, "9");

  // Undo restores clamped "10" (from logged "70") without emitting another action.
  const last = page.commands.at(-1);
  assert.notEqual(last.id, initial.id);
  page.withdraw(last.id);
  page.adopt();
  await settleProjection();
  assert.equal(slider().value, "10");
  assert.deepEqual(recorded, ["9"]);

  await stepTo("9");
  assert.deepEqual(recorded, ["9", "9"]);
});

test("lf-plain-worker draws initial authored state and updates when an agent report arrives", async (t) => {
  const html =
    '<main><lf-plain-worker id="wren" state="idle"></lf-plain-worker></main>';
  const page = createProjectedPage({ declarations: WORKER_REG, html });
  const { default: PlainWorker } = await import("../fixtures/widgets/plain-worker.ts");
  defineTestWidget("lf-plain-worker", PlainWorker);

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  page.adopt();
  await settleProjection();

  const output = () => host.querySelector("#wren output");
  assert.equal(output()?.textContent, "idle: no report yet");

  page.report("wren", "state", { value: "working", text: "checking the mount prices" });
  page.adopt();
  await settleProjection();
  assert.equal(output()?.textContent, "working: checking the mount prices");
});
