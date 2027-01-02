/** What a session is told of the files its pages show. */
import { assert, it } from "@effect/vitest";
import { Clock, Effect } from "effect";
import { fileCtimeMs } from "../platform/fs-ops";
import { withActivatedPage } from "../records/activation";
import { bindFile } from "../source/file-bindings";
import {
  agentWorkspaceLayer,
  claimSession,
  eventually,
  hook,
  hookContext,
  initPage,
  Workspace,
} from "./test-helpers";

const PAGE = (left: string) =>
  `<!doctype html><html lang="en"><head><title>Dinner</title></head><body><main><p>${left}</p></main></body></html>`;

it.layer(
  agentWorkspaceLayer({ prefix: "leaf-changed-files-", harness: "claude-code" }),
  { excludeTestServices: true, buildPerTest: true },
)("agents/changed-files", (it) => {
  it.effect(
    "the next message tells of each change to a file once, if the page is older",
    () =>
      Effect.gen(function* () {
        const { at, fs, path } = yield* Workspace;
        const file = at("restaurants.csv");
        /** Make `change` until the file's own clock puts it after everything so far, and
         *  wait for the log's clock to pass it too. */
        const made = Effect.fnUntraced(function* <E, R>(
          change: Effect.Effect<void, E, R>,
        ) {
          const now = yield* Clock.currentTimeMillis;
          const changed = yield* eventually(
            change.pipe(
              Effect.andThen(fileCtimeMs(file)),
              Effect.map((at = 0) => (at > now ? at : undefined)),
            ),
          );
          yield* eventually(
            Clock.currentTimeMillis.pipe(Effect.map((at) => at > changed || undefined)),
          );
        });
        const write = (text: string) => made(fs.writeFileString(file, text));
        const told = hook("claude-code", "UserPromptSubmit", "s1").pipe(
          Effect.map((out) => out !== "" && hookContext(out).includes(file)),
        );
        yield* write("37 of 40");
        const page = yield* initPage(at("page"), PAGE("Three seats are left."));
        yield* bindFile(page, "restaurants", file);

        // Changed before this session took the page, so nobody has told it.
        yield* write("38 of 40");
        yield* claimSession(page, { id: "s1" });
        assert.isTrue(yield* told);
        assert.isFalse(yield* told, "told of one change twice");

        const aside = at("restaurants.new");
        yield* made(
          fs
            .writeFileString(aside, "39 of 40")
            .pipe(
              Effect.andThen(fs.utimes(aside, 0, 0)),
              Effect.andThen(fs.rename(aside, file)),
            ),
        );
        assert.isTrue(yield* told, "missed a file moved into place with an old date");

        yield* write("40 of 40");
        yield* fs.writeFileString(path.join(page, "index.html"), PAGE("It is full."));
        yield* withActivatedPage(page, () => Effect.void);
        assert.isFalse(yield* told, "told of a change the page was revised after");
      }),
  );
});
