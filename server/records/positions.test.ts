import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Thread } from "../agents/thread";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { pageLog } from "../pages/exporting";
import { capturePageSnapshot } from "../pages/snapshot";
import { loadRevision } from "../source/revisions";
import { prospectiveActivation } from "./activation";
import { type EventRecord, readEvents } from "./events";
import { personWords } from "./findings";
import {
  AuthoredOrders,
  foldedPositions,
  markupValue,
  pageReading,
} from "./projection";
import { checkSource } from "./source-checks";
import { cmdStamp } from "./stamping";
import {
  TEST_PAGE,
  appendEvent,
  makeServingTestLayer,
  makeTestPage,
} from "./test-page";

const cardsHtml = (ids: string) =>
  [...ids]
    .map(
      (c) =>
        `<lf-card id="${c}" label="${c.toUpperCase()}"><strong>${c.toUpperCase()}</strong></lf-card>`,
    )
    .join("");

const boardMarkup = (todo: string, done = "", boardId = "b1") =>
  `<lf-board id="${boardId}"><lf-column id="c-todo" label="To do">${cardsHtml(todo)}</lf-column>` +
  `<lf-column id="c-done" label="Done">${cardsHtml(done)}</lf-column></lf-board>`;

const makeBoardFixture = (options?: Parameters<typeof makeTestPage>[0]) =>
  Effect.gen(function* () {
    const p = yield* makeTestPage({ prefix: "leaf-board-", ...options });
    const writeBoard = (todo: string, done = "") =>
      p.writeHtml(TEST_PAGE.replace("</main>", `${boardMarkup(todo, done)}</main>`));
    const stamp = (note = "version") => cmdStamp(p.pageDir, note);
    const move = (card: string, to: string, rank: string, revision = 1) =>
      appendEvent(p.pageDir, {
        kind: "action",
        author: "user",
        revision,
        widget: "b1",
        verb: "move",
        detail: { unit: card, value: to, rank },
      });
    const undo = (ev: EventRecord) =>
      appendEvent(p.pageDir, { kind: "undo", author: "user", undoes: ev.id });
    const folded = (boardId = "b1") =>
      cmdPageState(p.pageDir).pipe(
        Effect.map((s) => {
          const el = (s as WholePageState).elements.find(
            (e) => e["id"] === boardId && e["thread"] === null,
          )!;
          return (el["order"] as Record<string, Record<string, ReadonlyArray<string>>>)[
            "move"
          ]!;
        }),
      );
    const todoOrder = () => folded().pipe(Effect.map((o) => o["c-todo"]!));
    const dropXBetweenAAndB = () =>
      Effect.gen(function* () {
        yield* writeBoard("abc", "x");
        yield* stamp("v1");
        const m = yield* move("x", "c-todo", "1i");
        assert.deepStrictEqual(yield* todoOrder(), ["a", "x", "b", "c"]);
        return m;
      });
    return {
      ...p,
      writeBoard,
      stamp,
      move,
      undo,
      folded,
      todoOrder,
      dropXBetweenAAndB,
    };
  });

const withBoard = <A, E>(
  fn: (
    fx: Effect.Success<ReturnType<typeof makeBoardFixture>>,
  ) => Effect.Effect<A, E, any>,
  options?: Parameters<typeof makeTestPage>[0],
) =>
  Effect.gen(function* () {
    const fx = yield* makeBoardFixture(options);
    return yield* fn(fx).pipe(Effect.provide(makeServingTestLayer(fx.stateHome)));
  });

describe("records/projection — board position folds across revisions, undo, check, and export", () => {
  it("refuses reading a position verb via single-action markupValue", () => {
    assert.throws(
      () =>
        markupValue(
          "x",
          { unit: "unit", record: { kind: "position", within: "lf-column" } },
          new Map(),
          new Map(),
        ),
      /foldedPositions/,
    );
  });

  it.live(
    "keeps user card order across undo, reorders, added/removed cards, dropped/restored columns, and exact copies",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // Undo of d leaves c's move above a.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abcd");
              yield* fx.stamp();
              const dMove = yield* fx.move("d", "c-todo", "0i");
              yield* fx.move("c", "c-todo", "0r");
              assert.deepStrictEqual(yield* fx.todoOrder(), ["d", "c", "a", "b"]);
              yield* fx.undo(dMove);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "a", "b", "d"]);
            }),
          );

          // Adding a card beside a cross-column move keeps the move in force and undoable.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc");
              yield* fx.stamp();
              const m = yield* fx.move("a", "c-done", "i");
              yield* fx.writeBoard("abc", "n");
              assert.deepStrictEqual(
                (yield* checkSource(fx.pageDir, yield* readEvents(fx.pageDir))).errors,
                [],
              );
              yield* fx.stamp();
              const order = yield* fx.folded();
              assert.include(order["c-done"]!, "a");
              assert.deepStrictEqual(order["c-todo"], ["b", "c"]);
              yield* fx.undo(m);
              assert.deepStrictEqual(yield* fx.folded(), {
                "c-todo": ["a", "b", "c"],
                "c-done": ["n"],
              });
            }),
          );

          // Adding/removing cards beside a reorder keeps reordered card first.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc");
              yield* fx.stamp();
              yield* fx.move("c", "c-todo", "0i");
              yield* fx.writeBoard("abcn");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "a", "b", "n"]);
              yield* fx.writeBoard("bcn");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "b", "n"]);
            }),
          );

          // Moved card with no unmoved card above stays first across swaps and remains undoable.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abcd");
              yield* fx.stamp();
              const m = yield* fx.move("d", "c-todo", "0i");
              yield* fx.writeBoard("bacd");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["d", "b", "a", "c"]);
              yield* fx.undo(m);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["b", "a", "c", "d"]);
            }),
          );

          // Moved card stays right after the card above it across subsequent rewrites.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.dropXBetweenAAndB();
              yield* fx.writeBoard("naxbc");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
              yield* fx.writeBoard("nacxb");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "c", "b"]);
            }),
          );

          // Multiple cards moved into one gap keep their order when one is written in.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abcde");
              yield* fx.stamp();
              yield* fx.move("e", "c-todo", "1i");
              yield* fx.move("d", "c-todo", "1r");
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "e", "d", "b", "c"]);
              yield* fx.writeBoard("aebcd");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "e", "d", "b", "c"]);
            }),
          );

          // Undo reveals a hidden earlier move at its translated gap.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.dropXBetweenAAndB();
              const second = yield* fx.move("x", "c-todo", "4");
              yield* fx.writeBoard("nabc", "x");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "b", "c", "x"]);
              yield* fx.undo(second);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
            }),
          );

          // Undo withdraws one move and leaves remaining cards ordered.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc");
              yield* fx.stamp();
              yield* fx.move("a", "c-todo", "2i");
              const bMove = yield* fx.move("b", "c-todo", "2r");
              yield* fx.writeBoard("acb");
              yield* fx.stamp();
              yield* fx.undo(bMove);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
            }),
          );

          // Unrelated heading edit preserves user's column order.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc");
              yield* fx.stamp();
              yield* fx.move("a", "c-todo", "2i");
              yield* fx.move("c", "c-todo", "29");
              assert.deepStrictEqual(yield* fx.todoOrder(), ["b", "c", "a"]);
              yield* fx.writeHtml(
                (yield* fx.readText("index.html")).replace(
                  "<h2>Plan</h2>",
                  "<h2>Plans</h2>",
                ),
              );
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["b", "c", "a"]);
            }),
          );

          // Dropping and restoring a column preserves its user moves.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.dropXBetweenAAndB();
              yield* fx.writeHtml(
                TEST_PAGE.replace(
                  "</main>",
                  `<lf-board id="b1"><lf-column id="c-done" label="Done">${cardsHtml("abcx")}</lf-column></lf-board></main>`,
                ),
              );
              yield* fx.stamp();
              yield* fx.writeBoard("abc", "x");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "x", "b", "c"]);
            }),
          );

          // Copying the folded board verbatim shows it unchanged.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc");
              yield* fx.stamp();
              yield* fx.move("a", "c-todo", "2i");
              yield* fx.move("b", "c-todo", "4");
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
              yield* fx.writeBoard("acb");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
            }),
          );

          // Authored cards can move to any gap after a user move with zero check errors.
          for (const todo of ["baxc", "naxbmc", "xabc"]) {
            yield* withBoard((fx) =>
              Effect.gen(function* () {
                yield* fx.dropXBetweenAAndB();
                yield* fx.writeBoard(todo);
                assert.deepStrictEqual(
                  (yield* checkSource(fx.pageDir, yield* readEvents(fx.pageDir)))
                    .errors,
                  [],
                  todo,
                );
              }),
            );
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses stale moves on translated/changed columns with user message and admits moves when column held",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.dropXBetweenAAndB();
              yield* fx.writeBoard("nabc", "x");
              yield* fx.stamp();
              yield* fx.writeBoard("abc", "x");
              yield* fx.stamp();
              assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "x", "b", "c"]);
              const err = yield* fx.move("c", "c-todo", "19", 1).pipe(Effect.flip);
              assert.strictEqual(err._tag, "EventRefusedError");
              if (err._tag === "EventRefusedError") {
                assert.strictEqual(err.finding.code, "stale-move");
              }
            }),
          );

          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.writeBoard("abc", "x");
              yield* fx.stamp();
              yield* fx.writeBoard("nabc", "x");
              yield* fx.stamp();
              const err = yield* fx.move("x", "c-todo", "1i", 1).pipe(Effect.flip);
              assert.strictEqual(err._tag, "EventRefusedError");
              if (err._tag === "EventRefusedError") {
                assert.strictEqual(err.finding.code, "stale-move");
                assert.strictEqual(err.finding.values["container"], "c-todo");
                assert.strictEqual(
                  personWords(err.finding),
                  "The page changed while I moved this; move it again",
                );
              }
              yield* fx.move("x", "c-todo", "2i", 2);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
              yield* fx.writeHtml(
                (yield* fx.readText("index.html")).replace(
                  "<h2>Plan</h2>",
                  "<h2>Plans</h2>",
                ),
              );
              yield* fx.stamp();
              yield* fx.move("b", "c-done", "i", 2);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "c"]);
            }),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "render-check snapshot and export pageLog fold the board identically to publishing, and idless siblings do not shift indexes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // 1. Prospective render-check snapshot matches published board order.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              yield* fx.dropXBetweenAAndB();
              yield* fx.writeBoard("naxbc");
              const events = yield* readEvents(fx.pageDir);
              const checked = yield* checkSource(fx.pageDir, events);
              assert.deepStrictEqual(checked.errors, []);
              const act = yield* prospectiveActivation(fx.pageDir, events, checked);
              const snapshot = yield* capturePageSnapshot(
                fx.pageDir,
                checked.reading.document,
                checked.revision.candidate,
                {
                  url: "/",
                  artifact: checked.artifact!,
                  log: act ? [...events, act] : events,
                },
              );
              const snapPage = pageReading(
                checked.reading,
                snapshot.sourceInput.events,
                checked.revision.candidate,
              );
              const shown = foldedPositions(
                "b1",
                "move",
                { kind: "position", within: "lf-column" },
                AuthoredOrders.read(snapPage.reading),
                snapPage.projection,
              ).get("c-todo");
              yield* fx.stamp();
              assert.deepStrictEqual(shown, ["n", "a", "x", "b", "c"]);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
            }),
          );

          // 2. Export pageLog strips reply prose while preserving replaced ranks.
          yield* withBoard((fx) =>
            Effect.gen(function* () {
              const threads = yield* Thread;
              yield* fx.dropXBetweenAAndB();
              const root = yield* threads.cmdComment(fx.pageDir, "Where should x go?", {
                title: "Where",
              });
              yield* fx.writeBoard("naxbc");
              yield* threads.postReply(
                fx.pageDir,
                { parent: root.id },
                { text: "REPLYWORD kept x." },
              );
              const events = yield* readEvents(fx.pageDir);
              const stripped = pageLog(events);
              assert.notInclude(JSON.stringify(stripped), "REPLYWORD");
              const r2 = yield* loadRevision(fx.pageDir, 2, events);
              const exported = pageReading(r2.reading, stripped, 2);
              const shown = foldedPositions(
                "b1",
                "move",
                { kind: "position", within: "lf-column" },
                AuthoredOrders.read(exported.reading),
                exported.projection,
              ).get("c-todo");
              assert.deepStrictEqual(shown, ["n", "a", "x", "b", "c"]);
              assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
            }),
          );

          // 3. Idless custom siblings inside a column do not shift card indexes.
          yield* withBoard(
            (fx) =>
              Effect.gen(function* () {
                const initial = (yield* cmdPageState(fx.pageDir)) as WholePageState;
                assert.isTrue(initial.source.live, initial.source.error ?? undefined);
                yield* appendEvent(fx.pageDir, {
                  kind: "action",
                  author: "user",
                  revision: initial.active!.revision,
                  widget: "reading-board",
                  verb: "move",
                  detail: { unit: "reading-a", value: "reading-done", rank: "0i" },
                });
                assert.deepStrictEqual(
                  (yield* fx.folded("reading-board"))["reading-done"],
                  ["reading-a", "reading-b"],
                );
              }),
            {
              pageRegistry: {
                "lf-label": {
                  description: "An inline label.",
                  attributes: { properties: {} },
                  content: "markup",
                  owners: ["lf-column"],
                },
              },
              html: TEST_PAGE.replace(
                "<h2>Plan</h2>",
                '<h2>Plan</h2><lf-board id="reading-board">' +
                  '<lf-column id="reading-todo" label="To do"><lf-card id="reading-a">A</lf-card></lf-column>' +
                  '<lf-column id="reading-done" label="Done"><lf-label>Already reviewed</lf-label>' +
                  '<lf-card id="reading-b">B</lf-card></lf-column></lf-board>',
              ),
            },
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
