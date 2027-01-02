/**
 * A draft bound to a file under its own id (`server/records/draft-files.ts`): what a
 * revision writes there, and what the agent hears where the two hold different words.
 * `tests/e2e/browser/drafts/draft-files.spec.ts` holds the user's side.
 */
import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { Workspace } from "../agents/test-helpers";
import { runMainCli } from "../commands/cli-test-helpers";
import { activateSource } from "../records/activation";
import { hostBindingsPath } from "../source/file-bindings";
import { canonicalPath } from "../storage/files";
import {
  activatedPage,
  servePage,
  servingWorkspaceLayer,
} from "./serving-test-helpers";

const draft = (words: string, mark = "") =>
  `<h1 id="title">Reply</h1><lf-draft id="reply"${mark}><pre>${words}</pre></lf-draft>`;

it.layer(servingWorkspaceLayer({ prefix: "leaf-draft-files-" }), {
  excludeTestServices: true,
  buildPerTest: true,
})("server/records/draft-files", (it) => {
  it.effect("a file follows its draft, and the agent hears where it can't", () =>
    Effect.gen(function* () {
      const { dir, env, fs } = yield* Workspace;
      const pageDir = yield* activatedPage(dir, draft("First words."));
      const file = `${dir}/reply.md`;
      const read = fs.readFileString(file);
      const write = (text: string) => fs.writeFileString(file, text);
      const bind = runMainCli(["file", "bind", pageDir, "reply", file], { env });
      const revise = Effect.fnUntraced(function* (body: string) {
        const index = `${pageDir}/index.html`;
        const html = yield* fs.readFileString(index);
        yield* fs.writeFileString(
          index,
          html.replace(/<main>.*<\/main>/s, `<main>${body}</main>`),
        );
        assert.isNull((yield* activateSource(pageDir)).error);
      });
      const check = runMainCli(["page", "check", pageDir], { env }).pipe(
        Effect.map(({ stderr, stdout }) => stdout + stderr),
      );

      yield* write("Other words.\n");
      const refused = yield* bind;
      assert.notStrictEqual(refused.exitCode, 0);
      assert.include(refused.stderr + refused.stdout, "holds other words");
      yield* write("First words.\r\n");
      assert.strictEqual((yield* bind).exitCode, 0);
      assert.notInclude(yield* check, "holds other words");

      yield* revise(draft("Second words.\n\nAnd more."));
      assert.strictEqual(yield* read, "Second words.\r\n\r\nAnd more.\r\n");

      const { post } = yield* servePage(pageDir);
      const save = (value: string, attempt: string) =>
        post("api/event", {
          kind: "action",
          widget: "reply",
          verb: "edit",
          detail: { value },
          revision: 2,
          through_seq: 9,
          attempt: attempt.repeat(32),
        });
      assert.strictEqual((yield* save("The user's.", "a"))[0], 200);
      assert.strictEqual(yield* read, "The user's.\r\n");

      yield* write("Written elsewhere.\n");
      const [status, answer] = yield* save("The user's own.", "b");
      assert.strictEqual(status, 400);
      assert.include(answer["error"], "reply.md has other words in it");
      assert.include(yield* check, "holds other words");
      yield* fs.remove(yield* hostBindingsPath(yield* canonicalPath(pageDir)));
      const [, ungranted] = yield* save("The user's own.", "c");
      assert.include(ungranted["error"], "no longer has access to its file");
      yield* revise(draft("Third words.", ' invalidated=""'));
      assert.strictEqual(yield* read, "Written elsewhere.\n");
    }),
  );
});
