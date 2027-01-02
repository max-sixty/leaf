/** What Leaf answers Claude Code's permission dialogs with while Claude plans. */
import { assert, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { withPageTransaction } from "../records/transaction";
import { appendComment } from "../records/test-helpers";
import {
  agentWorkspaceLayer,
  claimSession,
  createPage,
  hook,
  initPage,
  Workspace,
} from "./test-helpers";

const PAGE = `<!doctype html><html><head><title>Plan</title></head><body><main>
<lf-group id="approve-q"><h2>Approve this plan?</h2><lf-options id="approve">
<lf-option id="approve-yes" label="Approve the plan"><strong>Approve the plan</strong></lf-option>
<lf-option id="approve-back" label="Send it back"><strong>Send it back</strong></lf-option>
</lf-options></lf-group></main></body></html>`;

const ALLOW = {
  hookSpecificOutput: {
    hookEventName: "PermissionRequest",
    decision: { behavior: "allow" },
  },
};

const ask = (sid: string, extra: Readonly<Record<string, unknown>>) =>
  hook("claude-code", "PermissionRequest", sid, { permission_mode: "plan", ...extra });

/** Claude asking to leave plan mode, on a page it holds in a turn of its own. */
const asking = Effect.fnUntraced(function* (sid: string) {
  const { at } = yield* Workspace;
  const page = yield* initPage(at(sid), PAGE);
  yield* claimSession(page, { id: sid });
  yield* hook("claude-code", "UserPromptSubmit", sid);
  const answer = yield* Effect.forkChild(
    ask(sid, { tool_name: "ExitPlanMode", tool_input: { plan: "# Plan" } }),
  );
  return { page, answer };
});

const choose = (page: string, option: string | null) =>
  withPageTransaction(page, {}, (txn) =>
    txn.appendAdmitted({
      kind: "action",
      author: "user",
      revision: 1,
      widget: "approve",
      verb: "choose",
      detail: { value: option === null ? null : [option] },
    }),
  );

it.layer(
  agentWorkspaceLayer({ prefix: "leaf-plan-mode-", harness: "claude-code", sid: "s1" }),
  {
    excludeTestServices: true,
    buildPerTest: true,
  },
)("agents/plan-mode", (it) => {
  it.effect("an answer on the page sends the plan back with the user's comments", () =>
    Effect.gen(function* () {
      const { answer, page } = yield* asking("s1");
      // A comment alone leaves the dialog, which the user may be about to answer.
      yield* appendComment(page, "Keep the old flag.");
      yield* Effect.sleep("300 millis");
      assert.isUndefined(answer.pollUnsafe());
      yield* choose(page, "approve-back");
      const { decision } = JSON.parse(yield* Fiber.join(answer)).hookSpecificOutput;
      assert.strictEqual(decision.behavior, "deny");
      assert.include(decision.message, "Keep the old flag.");
      assert.include(decision.message, "Send it back");
      // The dialog may have been answered first, so the next step still delivers both.
      const next = yield* hook("claude-code", "PostToolBatch", "s1");
      assert.include(next, "Keep the old flag.");
    }),
  );

  it.effect("no answer on a page approves a plan", () =>
    Effect.gen(function* () {
      const { answer, page } = yield* asking("s1");
      yield* choose(page, "approve-yes");
      const { decision } = JSON.parse(yield* Fiber.join(answer)).hookSpecificOutput;
      assert.strictEqual(decision.behavior, "deny");
    }),
  );

  it.effect("says nothing once the turn that asked has ended", () =>
    Effect.gen(function* () {
      const { answer, page } = yield* asking("s1");
      yield* hook("claude-code", "Stop", "s1");
      assert.strictEqual(yield* Fiber.join(answer), "");
      yield* choose(page, "approve-yes");
    }),
  );

  it.effect("only a page's source in Leaf's own directory is written unasked", () =>
    Effect.gen(function* () {
      const { at, fs, path, stateHome } = yield* Workspace;
      const pages = path.join(stateHome, "leaf/pages");
      const page = yield* createPage(pages, PAGE, "plan");
      const source = path.join(page, "index.html");
      const inProject = yield* createPage(at("repo/.leaf"), PAGE, "plan");
      yield* fs.writeFileString(at("repo/app.html"), "");
      yield* fs.makeDirectory(path.join(pages, "bare"));
      yield* fs.symlink(inProject, path.join(pages, "elsewhere"));
      const linked = yield* createPage(pages, PAGE, "linked");
      yield* fs.remove(path.join(linked, "index.html"));
      yield* fs.symlink(at("repo/app.html"), path.join(linked, "index.html"));

      const write = (file_path: string, extra = {}) =>
        ask("s1", { tool_name: "Write", tool_input: { file_path }, ...extra });
      assert.deepStrictEqual(JSON.parse(yield* write(source)), ALLOW);
      // Claude leaves plan mode only as the user says.
      for (const extra of [
        { tool_name: "ExitPlanMode" },
        { permission_mode: "default" },
      ])
        assert.strictEqual(yield* write(source, extra), "", JSON.stringify(extra));
      for (const file of [
        path.join(inProject, "index.html"),
        path.join(pages, "elsewhere/index.html"),
        path.join(linked, "index.html"),
        path.join(pages, "bare/index.html"),
        path.join(page, "events.jsonl"),
        `${page}/../../../../repo/app.html`,
        at("repo/app.html"),
      ])
        assert.strictEqual(yield* write(file), "", file);
    }),
  );
});
