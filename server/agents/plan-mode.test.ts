/** What Leaf answers Claude Code's hooks with about a plan. */
import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { withPageTransaction } from "../records/transaction";
import { appendComment } from "../records/test-helpers";
import { bindFile } from "../source/file-bindings";
import { Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { awaitSentBack, planSentBack } from "./plan-mode";
import { Sessions } from "./sessions";
import {
  agentWorkspaceLayer,
  claimSession,
  createPage,
  hook,
  initPage,
  withEnv,
  Workspace,
} from "./test-helpers";

/** A page that asks one question, of the widget `id`. */
const asks = (id: string) => `<!doctype html><html lang="en"><head><title>Plan</title>
</head><body><main><lf-group id="ask"><h2>Which?</h2><lf-options id="${id}">
<lf-option id="${id}-yes" label="Approve the plan"><strong>Approve the plan</strong></lf-option>
</lf-options></lf-group></main></body></html>`;

const ask = (extra: Readonly<Record<string, unknown>>) =>
  hook("claude-code", "PermissionRequest", "s1", { permission_mode: "plan", ...extra });

const leavePlanMode = ask({
  tool_name: "ExitPlanMode",
  tool_input: { plan: "# Plan" },
});

const held = Effect.fnUntraced(function* (name: string, question: string) {
  const { at } = yield* Workspace;
  const page = yield* initPage(at(name), asks(question));
  yield* claimSession(page, { id: "s1" });
  return page;
});

const press = (page: string, widget: string) =>
  withPageTransaction(page, {}, (txn) =>
    txn.appendAdmitted({
      kind: "action",
      author: "user",
      revision: 1,
      widget,
      verb: "choose",
      detail: { value: [`${widget}-yes`] },
    }),
  );

it.layer(
  agentWorkspaceLayer({ prefix: "leaf-plan-mode-", harness: "claude-code", sid: "s1" }),
  { excludeTestServices: true, buildPerTest: true },
)("agents/plan-mode", (it) => {
  it.effect(
    "only the plan's own question sends it back, with its page's comments",
    () =>
      Effect.gen(function* () {
        const plan = yield* held("plan", "send-plan-back-1");
        const other = yield* held("other", "theme");
        yield* hook("claude-code", "UserPromptSubmit", "s1");
        yield* appendComment(plan, "Keep the old flag.");
        yield* press(other, "theme");
        assert.isNull(yield* planSentBack("s1"));

        const transport = yield* HookTransport;
        const read = yield* Deferred.make<void>();
        const waiting = yield* awaitSentBack(
          yield* (yield* Harnesses).fromHook("claude-code", "s1"),
        ).pipe(
          Effect.scoped,
          Effect.provideService(HookTransport, {
            ...transport,
            pageInput: (page, session) =>
              transport
                .pageInput(page, session)
                .pipe(Effect.tap(() => Deferred.succeed(read, undefined))),
          }),
          Effect.forkChild,
        );
        yield* Deferred.await(read);
        yield* press(plan, "send-plan-back-1");
        const sent = yield* Fiber.join(waiting);
        const { decision } = JSON.parse(yield* leavePlanMode).hookSpecificOutput;
        assert.strictEqual(decision.message, sent);
        // Whatever its option says, no press on a page approves a plan.
        assert.strictEqual(decision.behavior, "deny");
        assert.include(decision.message, plan);
        assert.include(decision.message, "Keep the old flag.");
        assert.notInclude(decision.message, other);
        // The dialog may have been answered first, so the next step still delivers it all.
        const next = yield* hook("claude-code", "PostToolBatch", "s1");
        for (const page of [plan, other]) assert.include(next, page);
        assert.include(next, "Keep the old flag.");
      }),
  );

  it.effect("says nothing once the turn that asked has ended", () =>
    Effect.gen(function* () {
      yield* held("plan", "send-plan-back-1");
      yield* hook("claude-code", "UserPromptSubmit", "s1");
      const asked = yield* Effect.forkChild(leavePlanMode);
      yield* hook("claude-code", "Stop", "s1");
      assert.strictEqual(yield* Fiber.join(asked), "");
    }),
  );

  it.effect(
    "stops waiting once the plan is approved, though the turn goes on",
    () =>
      Effect.gen(function* () {
        yield* held("plan", "send-plan-back-1");
        yield* hook("claude-code", "UserPromptSubmit", "s1");
        const asked = yield* Effect.forkChild(leavePlanMode);
        while ((yield* (yield* Sessions).readState("s1"))?.dialogSince === undefined)
          yield* Effect.sleep("10 millis");
        yield* hook("claude-code", "PostToolUse", "s1", { tool_name: "ExitPlanMode" });
        assert.strictEqual(yield* Fiber.join(asked), "");
      }),
    30_000,
  );

  it.effect("an approved plan has Claude take its question off", () =>
    Effect.gen(function* () {
      const approved = hook("claude-code", "PostToolUse", "s1", {
        tool_name: "ExitPlanMode",
      });
      yield* held("other", "theme");
      yield* hook("claude-code", "UserPromptSubmit", "s1");
      assert.strictEqual(yield* approved, "");
      const plan = yield* held("plan", "send-plan-back-1");
      assert.include(yield* approved, `\`send-plan-back-1\` off ${plan}`);
    }),
  );

  it.effect(
    "only a page apart from the project and other sessions is written unasked",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, path, stateHome } = yield* Workspace;
        const pages = path.join(stateHome, "leaf/pages");
        const project = at("repo");
        yield* fs.makeDirectory(path.join(project, ".git"), { recursive: true });
        const repoFile = path.join(project, "app.html");
        yield* fs.writeFileString(repoFile, "");
        const make = (name: string) => createPage(pages, asks("theme"), name);
        const write = (page: string, extra = {}) =>
          ask({
            tool_name: "Write",
            tool_input: { file_path: path.join(page, "index.html") },
            cwd: project,
            ...extra,
          });
        const allowed = (answer: string) =>
          answer !== "" &&
          JSON.parse(answer).hookSpecificOutput.decision.behavior === "allow";

        const page = yield* make("plan");
        assert.isTrue(allowed(yield* write(page)));
        // Claude leaves plan mode only as the user says.
        assert.strictEqual(yield* write(page, { tool_name: "ExitPlanMode" }), "");
        assert.strictEqual(yield* write(page, { permission_mode: "default" }), "");

        const elsewhere = path.join(pages, "elsewhere");
        yield* fs.symlink(
          yield* createPage(path.join(project, ".leaf"), asks("theme"), "plan"),
          elsewhere,
        );
        const linked = yield* make("linked");
        yield* fs.remove(path.join(linked, "index.html"));
        yield* fs.symlink(repoFile, path.join(linked, "index.html"));
        const bare = path.join(pages, "bare");
        yield* fs.makeDirectory(bare);
        const theirs = yield* make("theirs");
        yield* claimSession(theirs, { id: "s2" });
        const saves = yield* make("saves");
        yield* bindFile(saves, "app", repoFile);
        for (const asked of [elsewhere, linked, bare, theirs, saves])
          assert.strictEqual(yield* write(asked), "", asked);
        for (const file_path of [path.join(page, "events.jsonl"), repoFile])
          assert.strictEqual(yield* write(page, { tool_input: { file_path } }), "");

        // The state home stands in the project, which Claude may have left for the page.
        const inProject = { ...env, CLAUDE_PROJECT_DIR: path.dirname(stateHome) };
        assert.strictEqual(
          yield* write(page, { cwd: page }).pipe(withEnv(inProject)),
          "",
        );
      }),
  );
});
