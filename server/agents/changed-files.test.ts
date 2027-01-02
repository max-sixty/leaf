/** What a session is told of the files its pages show. */
import { assert, it } from "@effect/vitest";
import { Clock, Effect } from "effect";
import { fileCtimeMs } from "../platform/fs-ops";
import { withActivatedPage } from "../records/activation";
import { appendComment } from "../records/test-helpers";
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
    "input names each file, text or not, that changed since the page's last revision",
    () =>
      Effect.gen(function* () {
        const { at, fs, path } = yield* Workspace;
        const guests = at("restaurants.csv");
        const letter = at("letter.docx");
        /** Make `change` until the file's own clock puts it after everything so far, and
         *  wait for the log's clock to pass it too. */
        const made = Effect.fnUntraced(function* <E, R>(
          file: string,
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
        const write = (file: string, text: string) =>
          made(file, fs.writeFileString(file, text));
        const told = (event: string) =>
          hook("claude-code", event, "s1").pipe(
            Effect.map((out) => {
              const context = out === "" ? "" : hookContext(out);
              return [guests, letter].filter((file) =>
                context.includes(`${file} changed at `),
              );
            }),
          );

        yield* write(guests, "37 of 40");
        yield* fs.writeFile(letter, Uint8Array.of(0x50, 0x4b, 0, 0xff));
        const page = yield* initPage(at("page"), PAGE("Three seats are left."));
        yield* bindFile(page, "restaurants", guests);
        yield* bindFile(page, "letter", letter);
        yield* claimSession(page, { id: "s1" });
        assert.deepStrictEqual(yield* told("UserPromptSubmit"), []);

        // While the agent works, a change waits for the user's next comment.
        const aside = at("restaurants.new");
        yield* made(
          guests,
          fs
            .writeFileString(aside, "39 of 40")
            .pipe(
              Effect.andThen(fs.utimes(aside, 0, 0)),
              Effect.andThen(fs.rename(aside, guests)),
            ),
        );
        assert.deepStrictEqual(yield* told("PostToolBatch"), []);
        yield* appendComment(page, "Can I offer two seats?");
        assert.deepStrictEqual(yield* told("PostToolBatch"), [guests]);

        yield* made(letter, fs.writeFile(letter, Uint8Array.of(0x50, 0x4b, 1, 0xff)));
        assert.deepStrictEqual(yield* told("UserPromptSubmit"), [guests, letter]);

        yield* fs.writeFileString(path.join(page, "index.html"), PAGE("One is left."));
        yield* withActivatedPage(page, () => Effect.void);
        assert.deepStrictEqual(yield* told("UserPromptSubmit"), []);
      }),
  );
});
