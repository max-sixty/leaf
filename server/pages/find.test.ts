/** What `server/pages/find.ts` finds of a page, and where it says to go for it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { TestClock } from "effect/testing";
import { makePageRunner } from "../records/contract-test-helpers";
import { cmdStamp } from "../records/stamping";
import { appendComment } from "../records/test-helpers";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { makeFinder } from "./find";
import { cmdInit } from "./vendoring";

const inPage = makePageRunner();
const ADDRESS = { host: "127.0.0.1", bind: "127.0.0.1", token: "token" };
const html = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main>${body}</main></body></html>`;

/** A page no session holds and no server serves, as a finished one stands, whose revisions
 *  are `drafts`. */
const finishedPage = Effect.fnUntraced(function* (
  name: string,
  drafts: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const page = join((yield* StateHome).pagesDir, name);
  yield* cmdInit(page, { selected: ["default"] });
  for (const [at, draft] of drafts.entries()) {
    yield* fs.writeFileString(join(page, "index.html"), draft);
    yield* cmdStamp(page, `v${at + 1}`);
  }
  return { page, key: pageKeyOfCanonical(page) };
});

describe("find", () => {
  it.effect(
    "finds a finished page by all it ever said, and says where that stands",
    () =>
      inPage("leaf-find-", (own) =>
        Effect.gen(function* () {
          const edge = yield* finishedPage("edge", [
            html(
              "The panel's edge",
              `<h2 id="why">Why gray</h2><p id="contrast">Blue fails contrast on a dark screen.</p>`,
            ),
            html("Wrapping up", `<h2 id="why">Why gray</h2><p>Landed.</p>`),
          ]);
          yield* finishedPage("other", [html("Memory", "<p>Nothing on color.</p>")]);
          yield* appendComment(edge.page, "make the border thinner too", "c1");
          const { find } = yield* makeFinder(own, ADDRESS);
          const best = (query: string) =>
            Effect.map(find(query), ([first]) => first && { ...first, ts: "" });
          const found = {
            page_key: edge.key,
            title: "Wrapping up",
            ts: "",
            missing: 0,
          };
          const said = (text: string) => ({
            text,
            ts: null,
            target: null,
            thread: null,
          });

          // A title it no longer has, whose words come in any order.
          const titled = yield* best("edge of the panel");
          assert.strictEqual(
            titled?.passage.text,
            "The \u0001panel\u0002's \u0001edge\u0002",
          );
          // Words its last revision cut go to no place, and one it kept goes to its own.
          assert.deepStrictEqual(yield* best("contrasts"), {
            ...found,
            passage: {
              voice: "page",
              ...said("Blue fails \u0001contrast\u0002 on a dark screen."),
            },
          });
          const kept = {
            voice: "heading",
            ...said("Why \u0001gray\u0002"),
            target: "why",
          };
          assert.deepStrictEqual(yield* best("why is it gray?"), {
            ...found,
            passage: kept as typeof kept & { voice: "heading" },
          });
          const asked = yield* best("thinner border");
          assert.deepInclude(asked?.passage, { voice: "user", thread: "c1" });
          // A word it holds nowhere costs it no place, and is counted.
          assert.strictEqual((yield* best("thinner border zebra"))?.missing, 1);
          assert.deepStrictEqual(yield* find("zebra"), []);
          assert.deepStrictEqual(yield* find(" "), []);

          // What is said since the last search is found by the next.
          yield* appendComment(edge.page, "and the zebra crossing");
          yield* TestClock.adjust("1 second");
          assert.strictEqual((yield* best("zebra"))?.page_key, edge.key);
          yield* (yield* FileSystem.FileSystem).remove(edge.page, { recursive: true });
          yield* TestClock.adjust("1 second");
          assert.deepStrictEqual(yield* find("zebra"), []);
        }),
      ),
  );

  it.live("serves one finished page at a time", () =>
    inPage("leaf-find-open-", (own) =>
      Effect.gen(function* () {
        const [first, second] = yield* Effect.forEach(["First", "Second"], (title) =>
          finishedPage(title, [html(title, `<p>${title} body</p>`)]),
        );
        const { open } = yield* makeFinder(own, ADDRESS);
        const read = (url: string) =>
          Effect.promise(() =>
            fetch(url, { redirect: "manual" }).then(
              async (response) => response.ok && (await response.text()),
              () => "refused",
            ),
          );
        const was = yield* open(first!.key);
        assert.include(yield* read(was), "First body");
        assert.strictEqual(yield* open(first!.key), was);
        const is = yield* open(second!.key);
        assert.include(yield* read(is), "Second body");
        assert.strictEqual(yield* read(was), "refused");
        const gone = yield* Effect.flip(open("no such page"));
        assert.strictEqual((gone as { reason?: string }).reason, "That page is gone");
      }),
    ),
  );
});
