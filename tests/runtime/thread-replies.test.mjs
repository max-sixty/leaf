/* Thread reply widgets running on Leaf's single-tree Seat backed by live server `foldPage`:
   - thread body (`lf-draft` and async `lf-delayed-body`) initial source capture before
     upgrade, edit projection, and undo restoring exact baseline & DOM identity
   - reply widgets replaying across page revisions, withdrawing on undo, and counting in
     their own local `<lf-tally>`
   - a Done press already in flight ignoring a duplicate click without a second action
   - resolving a thread withdrawing the question inside it while keeping the widget */
import assert from "node:assert/strict";
import test from "node:test";
import { Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { CommandDispatch } from "/runtime/records/app-services.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { questionsCountAtom } from "/runtime/state/work-list-api.js";
import { mountTree } from "./mount-tree.mjs";
import { createProjectedPage, settleProjection } from "./served-projection.mjs";
import { defineTestWidget } from "./test-widgets.mjs";

const REPLY_HOST_HTML =
  '<main><h1 id="title">Thread replies</h1><p id="p1">Host prose.</p></main>';

for (const asynchronous of [false, true]) {
  test(`thread body initial state comes from source before upgrade (${asynchronous ? "async-body" : "draft"})`, async (t) => {
    const tag = asynchronous ? "lf-delayed-body" : "lf-draft";
    const declarations = asynchronous
      ? {
          [tag]: {
            description: "A body normalized by an asynchronous renderer.",
            attributes: { properties: {}, required: ["id"] },
            content: "data",
            verbatim: true,
            verbs: { edit: { unit: "widget", record: { kind: "body" } } },
          },
        }
      : {};
    const page = createProjectedPage({ declarations, html: REPLY_HOST_HTML });
    const widgetMod = asynchronous
      ? await import("../fixtures/widgets/delayed-body.ts")
      : await import("../../packages/default/widgets/lf-draft.ts");
    defineTestWidget(tag, widgetMod.default);

    const markup = `<${tag} id="reply-body">\n<pre>\n    First line.\n    Second line.\n</pre></${tag}>`;
    const root = page.comment("Please draft it.");
    const reply = page.reply(root.id, `Edit these words.\n\n${markup}`);
    page.adopt();

    const prepared = page.preparedMessage(reply.id);
    assert.ok(prepared);
    const expectedBaseline = prepared.authored.get("reply-body").state.edit.value;
    assert.ok(expectedBaseline.includes("    First line.\n    Second line.\n"));

    const host = document.createElement("div");
    document.body.append(host);
    const tree = mountTree(host, prepared.sourceNodes);
    t.after(() => {
      tree.close();
      host.remove();
    });
    await settleProjection();

    const widget = host.querySelector("#reply-body");
    const body = widget.querySelector(asynchronous ? "pre" : ".lf-draft-body");
    assert.equal(
      body.textContent.trim().replace(/\s+/g, " "),
      asynchronous ? "Presentation-only rewrite." : "First line. Second line.",
    );

    const editAction = page.action("reply-body", "edit", {
      value: "User's exact words.\n",
    });
    page.adopt();
    await settleProjection();
    assert.equal(body.textContent, "User's exact words.\n");

    page.withdraw(editAction.id);
    page.adopt();
    await settleProjection();
    assert.equal(
      body.textContent.trim().replace(/\s+/g, " "),
      "First line. Second line.",
    );
    if (asynchronous) {
      assert.equal(body.textContent, expectedBaseline);
    } else {
      assert.equal(body.getAttribute("data-lf-source-words"), expectedBaseline);
    }
    assert.equal(widget, host.querySelector("#reply-body"));
  });
}

test("reply widgets replay across page revisions, withdraw on undo, and count in their own local tally", async (t) => {
  const page = createProjectedPage({ html: REPLY_HOST_HTML });
  const [{ default: Options }, { default: Tally }] = await Promise.all([
    import("../../packages/default/widgets/lf-options.ts"),
    import("../../packages/default/widgets/lf-tally.ts"),
  ]);
  defineTestWidget("lf-options", Options);
  defineTestWidget("lf-tally", Tally);

  const sampleMarkup =
    '<lf-options id="rp-live">' +
    '<lf-option id="rp-shim">Compatibility shim</lf-option>' +
    '<lf-option id="rp-cut">Clean cutover</lf-option></lf-options>';
  const jobsMarkup =
    '<div id="jobs-local">' +
    '<lf-tally id="jobs-tally" for="jobs-local" next></lf-tally>' +
    '<lf-options id="jobs-where">' +
    '<lf-option id="jobs-here">Here</lf-option>' +
    '<lf-option id="jobs-there">There</lf-option></lf-options></div>';

  const root1 = page.comment("Which of these?");
  const reply1 = page.reply(root1.id, `Pick one.\n\n${sampleMarkup}`);
  const root2 = page.comment("Where should the jobs run?");
  const reply2 = page.reply(root2.id, `Choose one.\n\n${jobsMarkup}`);
  const choice = page.action("rp-live", "choose", { value: ["rp-shim"] });
  page.adopt();

  const prep1 = page.preparedMessage(reply1.id);
  const prep2 = page.preparedMessage(reply2.id);
  assert.ok(prep1 && prep2);

  const host = document.createElement("div");
  document.body.append(host);
  const tree1 = mountTree(host, prep1.sourceNodes);
  const jobsHost = document.createElement("div");
  document.body.append(jobsHost);
  const tree2 = mountTree(jobsHost, prep2.sourceNodes);
  t.after(() => {
    tree1.close();
    tree2.close();
    host.remove();
    jobsHost.remove();
  });
  await settleProjection();

  assert.equal(host.querySelector("#rp-shim").hasAttribute("selected"), true);
  assert.equal(host.querySelectorAll("#rp-live lf-option[selected]").length, 1);

  // Page advances to next revision: reply widget carries its logged choice forward.
  page.stage(REPLY_HOST_HTML, page.doc.revision + 1);
  page.adopt();
  await settleProjection();
  assert.equal(host.querySelector("#rp-shim").hasAttribute("selected"), true);

  // Undo withdraws the reply choice.
  page.withdraw(choice.id);
  page.adopt();
  await settleProjection();
  assert.equal(host.querySelectorAll("#rp-live lf-option[selected]").length, 0);

  // Local `<lf-tally for="jobs-local" next>` counts the unanswered question inside `jobs-local`.
  assert.equal(jobsHost.querySelectorAll("#jobs-tally .lf-tally-next").length, 1);
  assert.notEqual(
    jobsHost.querySelector("#jobs-tally").textContent.trim(),
    "Nothing to answer",
  );
});

test("a Done press already in flight ignores a duplicate click, and resolving a thread withdraws its question", async (t) => {
  const page = createProjectedPage({ html: REPLY_HOST_HTML });
  const { default: Options } =
    await import("../../packages/default/widgets/lf-options.ts");
  defineTestWidget("lf-options", Options);

  const multiMarkup =
    '<lf-group id="tq-set-decision" label="Which extras apply?">' +
    '<lf-options id="tq-set" multiple>' +
    '<lf-option id="tq-logs">Logs</lf-option>' +
    '<lf-option id="tq-metrics">Metrics</lf-option></lf-options></lf-group>';
  const singleMarkup =
    '<lf-group id="tq-one-decision" label="Which store?">' +
    '<lf-options id="tq-one">' +
    '<lf-option id="tq-redis">Redis</lf-option>' +
    '<lf-option id="tq-cookie">Signed cookie</lf-option></lf-options></lf-group>';

  const multi = page.comment(`Pick any.\n\n${multiMarkup}`, {
    author: "agent",
    agent: "Claude",
  });
  const single = page.comment(`Which store?\n\n${singleMarkup}`, {
    author: "agent",
    agent: "Claude",
  });

  const recorded = [];
  const restoreDispatch = provideDocumentLayer(
    document,
    Layer.succeed(CommandDispatch, {
      recordWidgetAction: (target, payload) => {
        recorded.push([target.id, payload.verb, payload.detail]);
        applicationState.enqueue({
          kind: "action",
          author: "user",
          revision: page.doc.revision,
          widget: target.id,
          verb: payload.verb,
          detail: payload.detail,
          attempt: `att-done-${recorded.length}`,
        });
      },
      takeBackWidgetAction: () => {},
    }),
  );
  t.after(() => {
    restoreDispatch();
    for (const entry of applicationState.peek().unresolved)
      applicationState.refuse(entry.event.attempt);
  });

  const beforeResolve = page.adopt();
  const prepMulti = page.preparedMessage(multi.id);
  const prepSingle = page.preparedMessage(single.id);
  assert.ok(prepMulti && prepSingle);

  const host = document.createElement("div");
  document.body.append(host);
  const multiTree = mountTree(host, prepMulti.sourceNodes);
  const singleHost = document.createElement("div");
  document.body.append(singleHost);
  const singleTree = mountTree(singleHost, prepSingle.sourceNodes);
  t.after(() => {
    multiTree.close();
    singleTree.close();
    host.remove();
    singleHost.remove();
  });
  await settleProjection();

  // 1. Clicking Done while an empty Done is already in flight stays pressed and emits only once.
  const doneBtn = () => host.querySelector("#tq-set .lf-done");
  assert.equal(doneBtn().getAttribute("aria-pressed"), "false");
  doneBtn().click();
  await settleProjection();
  assert.equal(doneBtn().getAttribute("aria-pressed"), "true");
  assert.notEqual(doneBtn().getAttribute("aria-busy"), "true");
  doneBtn().click();
  await settleProjection();
  assert.equal(doneBtn().getAttribute("aria-pressed"), "true");
  assert.deepEqual(recorded, [["tq-set", "choose", { value: [] }]]);

  // 2. Resolving the `single` thread clears its server question `next_actor` (to `null`),
  //    drops it from Questions while keeping `#tq-one` unanswered in the DOM.
  const countBefore = readAtom(questionsCountAtom);
  const singleQuestionBefore = beforeResolve.browser.views[
    String(page.doc.revision)
  ].questions.find((q) => q.id === "widget:tq-one");
  assert.equal(singleQuestionBefore?.next_actor, "user");

  page.resolve(single.id, { author: "agent", agent: "Claude" });
  const afterResolve = page.adopt();
  await settleProjection();
  const singleQuestionAfter = afterResolve.browser.views[
    String(page.doc.revision)
  ].questions.find((q) => q.id === "widget:tq-one");
  assert.equal(singleQuestionAfter?.next_actor, null);
  assert.equal(readAtom(questionsCountAtom), countBefore - 1);
  assert.ok(singleHost.querySelector("#tq-one"));
  assert.equal(singleHost.querySelector("#tq-redis").hasAttribute("selected"), false);
});
