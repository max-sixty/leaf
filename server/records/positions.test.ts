import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { Thread } from "../agents/thread";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { pageLog } from "../pages/exporting";
import { cmdPageCheck } from "../pages/page-check";
import * as pageServer from "../serving/page-server";
import type { PageSource } from "../serving/page-source";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import { loadRevision } from "../source/revisions";
import { makeServingTestLayer, makeTestPage } from "./contract-test-helpers";
import { TEST_PAGE, appendEvent } from "./test-helpers";
import { type EventRecord, readEvents } from "./events";
import {
  AuthoredOrders,
  type PageReading,
  foldedPositions,
  markupValue,
  pageReading,
} from "./projection";
import { checkSource } from "./source-checks";
import { cmdStamp } from "./stamping";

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

const todoOn = (page: PageReading) =>
  foldedPositions(
    "b1",
    "move",
    { kind: "position", within: "lf-column" },
    AuthoredOrders.read(page.reading),
    page.projection,
  ).get("c-todo");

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

type BoardFixture = Effect.Success<ReturnType<typeof makeBoardFixture>>;

const withBoard = <Eff extends Effect.Effect<any, any, any>, A>(
  body: (fx: BoardFixture) => Generator<Eff, A, never>,
  options?: Parameters<typeof makeTestPage>[0],
) =>
  Effect.gen(function* () {
    const fx = yield* makeBoardFixture(options);
    return yield* Effect.gen(() => body(fx)).pipe(
      Effect.provide(makeServingTestLayer(fx.stateHome)),
    );
  });

describe("records/projection — board position folds across revisions, undo, check, and export", () => {
  it("reads the container a unit is authored in as its position in the markup", () => {
    const { byId } = parseSourceDocument(
      '<main><lf-board id="b"><lf-column id="c"><lf-card id="x">X</lf-card></lf-column></lf-board></main>',
    );
    const move = {
      unit: "unit",
      record: { kind: "position", within: "lf-column" },
    } as const;
    assert.strictEqual(markupValue("x", move, byId, new Map()), "c");
  });

  it.live(
    "keeps user card order across undo, reorders, added/removed cards, dropped/restored columns, and exact copies",
    () =>
      Effect.gen(function* () {
        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abcd");
          yield* fx.stamp();
          const dMove = yield* fx.move("d", "c-todo", "0i");
          yield* fx.move("c", "c-todo", "0r");
          assert.deepStrictEqual(yield* fx.todoOrder(), ["d", "c", "a", "b"]);
          yield* fx.undo(dMove);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "a", "b", "d"]);
        });

        yield* withBoard(function* (fx) {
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
        });

        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abc");
          yield* fx.stamp();
          yield* fx.move("c", "c-todo", "0i");
          yield* fx.writeBoard("abcn");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "a", "b", "n"]);
          yield* fx.writeBoard("bcn");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["c", "b", "n"]);
        });

        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abcd");
          yield* fx.stamp();
          const m = yield* fx.move("d", "c-todo", "0i");
          yield* fx.writeBoard("bacd");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["d", "b", "a", "c"]);
          yield* fx.undo(m);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["b", "a", "c", "d"]);
        });

        yield* withBoard(function* (fx) {
          yield* fx.dropXBetweenAAndB();
          yield* fx.writeBoard("naxbc");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
          yield* fx.writeBoard("nacxb");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "c", "b"]);
        });

        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abcde");
          yield* fx.stamp();
          yield* fx.move("e", "c-todo", "1i");
          yield* fx.move("d", "c-todo", "1r");
          assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "e", "d", "b", "c"]);
          yield* fx.writeBoard("aebcd");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "e", "d", "b", "c"]);
        });

        yield* withBoard(function* (fx) {
          yield* fx.dropXBetweenAAndB();
          const second = yield* fx.move("x", "c-todo", "4");
          yield* fx.writeBoard("nabc", "x");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "b", "c", "x"]);
          yield* fx.undo(second);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
        });

        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abc");
          yield* fx.stamp();
          yield* fx.move("a", "c-todo", "2i");
          const bMove = yield* fx.move("b", "c-todo", "2r");
          yield* fx.writeBoard("acb");
          yield* fx.stamp();
          yield* fx.undo(bMove);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
        });

        yield* withBoard(function* (fx) {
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
        });

        yield* withBoard(function* (fx) {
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
        });

        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abc");
          yield* fx.stamp();
          yield* fx.move("a", "c-todo", "2i");
          yield* fx.move("b", "c-todo", "4");
          assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
          yield* fx.writeBoard("acb");
          yield* fx.stamp();
          assert.deepStrictEqual(yield* fx.todoOrder(), ["a", "c", "b"]);
        });

        for (const todo of ["baxc", "naxbmc", "xabc"]) {
          yield* withBoard(function* (fx) {
            yield* fx.dropXBetweenAAndB();
            yield* fx.writeBoard(todo);
            assert.deepStrictEqual(
              (yield* checkSource(fx.pageDir, yield* readEvents(fx.pageDir))).errors,
              [],
              todo,
            );
          });
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "places a move from a replaced revision between the neighbors it was dropped between",
    () =>
      Effect.gen(function* () {
        // Dropped between a and b, several revisions back, and logged before them or after.
        for (const late of [false, true])
          for (const [todo, order] of [
            ["nabmc", "naxbmc"],
            ["bc", "xbc"],
            ["ac", "axc"],
          ] as const)
            yield* withBoard(function* (fx) {
              yield* fx.writeBoard("abc", "x");
              yield* fx.stamp();
              if (!late) yield* fx.move("x", "c-todo", "1i");
              yield* fx.writeBoard("nabc", "x");
              yield* fx.stamp();
              yield* fx.writeBoard(todo, "x");
              yield* fx.stamp();
              if (late) yield* fx.move("x", "c-todo", "1i", 1);
              assert.strictEqual((yield* fx.todoOrder()).join(""), order);
            });

        // Beside a card an earlier move put there, whose rank each revision changed,
        // and which keeps its side once that move or this one is undone.
        for (const revisions of [["nabc"], ["nabc", "abc"]])
          for (const [rank, order] of [
            ["19", "ayxbc"],
            ["1r", "axybc"],
          ] as const)
            yield* withBoard(function* (fx) {
              yield* fx.writeBoard("abc", "xy");
              yield* fx.stamp();
              const earlier = yield* fx.move("x", "c-todo", "1i");
              for (const todo of revisions) {
                yield* fx.writeBoard(todo, "xy");
                yield* fx.stamp();
              }
              const late = yield* fx.move("y", "c-todo", rank, 1);
              const head = revisions.length === 1 ? ["n"] : [];
              assert.deepStrictEqual(yield* fx.todoOrder(), [...head, ...order]);
              yield* fx.undo(earlier);
              assert.deepStrictEqual(yield* fx.todoOrder(), [...head, ..."aybc"]);
              yield* fx.undo(late);
              assert.deepStrictEqual(yield* fx.todoOrder(), [...head, ..."abc"]);
            });

        // Cards placed on the newest revision keep their places around it.
        for (const [todo, order] of [
          ["abc", "azxbcy"],
          ["nabc", "nazxbcy"],
        ] as const)
          yield* withBoard(function* (fx) {
            yield* fx.writeBoard("abc", "xyz");
            yield* fx.stamp();
            yield* fx.move("x", "c-todo", "1i");
            yield* fx.writeBoard(todo, "xyz");
            yield* fx.writeHtml(
              (yield* fx.readText("index.html")).replace("Plan</h2>", "Plans</h2>"),
            );
            yield* fx.stamp();
            yield* fx.move("z", "c-todo", todo === "abc" ? "19" : "200i", 2);
            assert.strictEqual((yield* fx.todoOrder()).join(""), order.slice(0, -1));
            yield* fx.move("y", "c-todo", "4", 1);
            assert.strictEqual((yield* fx.todoOrder()).join(""), order);
          });

        // The revision it was made on still shows it where it was dropped.
        yield* withBoard(function* (fx) {
          yield* fx.writeBoard("abc", "x");
          yield* fx.stamp();
          yield* fx.writeBoard("nabc", "x");
          yield* fx.stamp();
          yield* fx.move("x", "c-todo", "1i", 1);
          const events = yield* readEvents(fx.pageDir);
          const { reading } = yield* loadRevision(fx.pageDir, 1, events);
          assert.deepStrictEqual(todoOn(pageReading(reading, events, 1)), [
            "a",
            "x",
            "b",
            "c",
          ]);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
        });
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "render-check snapshot and export pageLog fold the board identically to publishing, beside a member of another tag",
    () =>
      Effect.gen(function* () {
        yield* withBoard(function* (fx) {
          yield* fx.dropXBetweenAAndB();
          yield* fx.writeBoard("naxbc");
          class ServedSnapshot {
            readonly _tag = "ServedSnapshot";
            readonly snapshot: PageSource;
            constructor(snapshot: PageSource) {
              this.snapshot = snapshot;
            }
          }
          const spy = vi
            .spyOn(pageServer, "startPageServer")
            .mockImplementation((options) =>
              options.snapshot !== undefined
                ? (Effect.fail(new ServedSnapshot(options.snapshot)) as never)
                : pageServer.startPageServer(options),
            );
          const served = yield* cmdPageCheck(fx.pageDir, { render: true }).pipe(
            Effect.flip,
            Effect.ensuring(Effect.sync(() => spy.mockRestore())),
          );
          assert.instanceOf(served, ServedSnapshot);
          const { snapshot } = served as ServedSnapshot;
          const revision = yield* snapshot.activeRevision;
          assert.isNotNull(revision);
          const candidate = yield* snapshot.executingFor(revision!);
          const snapReading = createSourceReading(
            parseSourceDocument(new TextDecoder().decode(candidate.artifact.html)),
            candidate.registry,
          );
          const snapPage = pageReading(snapReading, yield* snapshot.events, revision!);
          const shown = todoOn(snapPage);
          yield* fx.stamp();
          assert.deepStrictEqual(shown, ["n", "a", "x", "b", "c"]);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
        });

        yield* withBoard(function* (fx) {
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
          const shown = todoOn(exported);
          assert.deepStrictEqual(shown, ["n", "a", "x", "b", "c"]);
          assert.deepStrictEqual(yield* fx.todoOrder(), ["n", "a", "x", "b", "c"]);
        });

        yield* withBoard(
          function* (fx) {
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
              ["reading-a", "reading-label", "reading-b"],
            );
          },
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
                '<lf-column id="reading-done" label="Done"><lf-label id="reading-label">Already reviewed</lf-label>' +
                '<lf-card id="reading-b">B</lf-card></lf-column></lf-board>',
            ),
          },
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
