/**
 * Cross-runtime JSON fixture parity tests for `server/records/`:
 * - `tests/rank_cases.json` (`authoredRank`, `byRank`, `rankAt`, `RANK`, `detailSchema`, `foldedPositions`)
 * - `tests/thread_count_cases.json` (`threadCounts`)
 * - `tests/turn_cases.json` (`buildThreads` + `exchange` + `turnMessage`)
 */
import { describe, expect, test } from "vitest";
import { authoredRank, byRank, rankAt } from "../../browser/runtime/lib/rank";
import rankFixture from "../../tests/rank_cases.json";
import threadCountFixture from "../../tests/thread_count_cases.json";
import turnFixture from "../../tests/turn_cases.json";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  RANK,
  type RegistryObject,
  detailSchema,
  stateDefinition,
} from "../source/registry";
import { schemaComplaint } from "../source/schema";
import { threadCounts } from "./activity";
import { type EventRecord, toEventRecord } from "./events";
import { AuthoredOrders, foldedPositions, stateProjection } from "./projection";
import { buildThreads, exchange, turnMessage } from "./threads";

const BOARD_REGISTRY: ComposedRegistry = {
  ...EMPTY_COMPOSED_REGISTRY,
  "lf-board": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    verbs: {
      move: {
        unit: "unit",
        record: { kind: "position", within: "lf-column" },
      },
    },
  },
  "lf-column": {
    owners: ["lf-board"],
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
  "lf-card": {
    owners: ["lf-column"],
    content: "prose",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
};

describe("tests/rank_cases.json", () => {
  test("RANK pattern matches fixture", () => {
    expect(RANK).toBe(rankFixture.pattern);
  });

  test("authoredRank matches every fixture index", () => {
    for (const pair of rankFixture.authored) {
      const index = pair[0] as number;
      const expected = pair[1] as string;
      expect(authoredRank(index)).toBe(expected);
    }
  });

  test("detailSchema validates valid and invalid ranks", () => {
    const entry = BOARD_REGISTRY["lf-board"] as RegistryObject;
    const spec = (entry["verbs"] as Record<string, Record<string, unknown>>)["move"]!;
    const schema = detailSchema(entry, spec);
    for (const rank of rankFixture.valid) {
      expect(schemaComplaint(schema, { unit: "c1", value: "todo", rank })).toBeNull();
    }
    for (const rank of rankFixture.invalid) {
      expect(
        schemaComplaint(schema, { unit: "c1", value: "todo", rank }),
      ).not.toBeNull();
    }
  });

  test("rankAt and byRank preserve strict ordering", () => {
    const state = {
      value: { col: ["a", "b", "c"] },
      ranks: { a: "1", b: "2", c: "3" },
    };
    const beforeFirst = rankAt(state, "col", 0, "x");
    const between = rankAt(state, "col", 1, "x");
    const afterLast = rankAt(state, "col", 3, "x");
    const cmp = byRank({
      ...state.ranks,
      x0: beforeFirst,
      x1: between,
      x2: afterLast,
    });
    expect(cmp("x0", "a")).toBeLessThan(0);
    expect(cmp("a", "x1")).toBeLessThan(0);
    expect(cmp("x1", "b")).toBeLessThan(0);
    expect(cmp("c", "x2")).toBeLessThan(0);
  });

  for (const foldCase of rankFixture.folds) {
    test(`fold: ${foldCase.name}`, () => {
      const columnsMarkup = Object.entries(foldCase.authored)
        .map(
          ([col, cards]) =>
            `<lf-column id="${col}">${cards.map((card) => `<lf-card id="${card}">${card}</lf-card>`).join("")}</lf-column>`,
        )
        .join("");
      const doc = parseSourceDocument(
        `<main><lf-board id="board">${columnsMarkup}</lf-board></main>`,
      );
      const reading = createSourceReading(doc, BOARD_REGISTRY);

      const events: Array<EventRecord> = [];
      let seq = 1;
      const translated: Record<string, string> = {};
      for (const move of foldCase.moves) {
        const id = `m${seq}`;
        if ("translated" in move && typeof move.translated === "string") {
          translated[id] = move.translated;
        }
        events.push({
          kind: "action",
          id,
          seq,
          ts: `2026-01-01T00:00:0${seq}Z`,
          author: "user",
          revision: 1,
          widget: "board",
          verb: "move",
          detail: { unit: move.card, value: move.to, rank: move.rank },
          meaning: {
            scope: "page",
            units: [move.card],
            depends: ["board", move.card, move.to].sort(),
            state: stateDefinition(
              "lf-board",
              BOARD_REGISTRY["lf-board"] as RegistryObject,
              (
                (BOARD_REGISTRY["lf-board"] as RegistryObject)["verbs"] as Record<
                  string,
                  Record<string, unknown>
                >
              )["move"]!,
            ) as never,
          },
          attention: false,
        });
        seq++;
      }

      if (Object.keys(translated).length > 0) {
        events.push({
          kind: "activation",
          id: "rev2",
          seq,
          ts: "2026-01-01T00:01:00Z",
          author: "page",
          revision: 2,
          activation: "r2-0000000000000000",
          replaced: { asked: [], ids: [], bindings: {}, ranks: translated },
          attention: false,
        });
      }

      const projection = stateProjection(
        events,
        doc.byId,
        reading.spoken,
        BOARD_REGISTRY,
        Object.keys(translated).length > 0 ? 2 : 1,
      );
      const spec = (
        (BOARD_REGISTRY["lf-board"] as RegistryObject)["verbs"] as Record<
          string,
          { readonly record: { readonly kind: "position"; readonly within: string } }
        >
      )["move"]!;
      const orders = AuthoredOrders.read(reading);
      const folded = foldedPositions("board", "move", spec.record, orders, projection);
      expect(Object.fromEntries(folded)).toEqual(foldCase.order);
    });
  }
});

describe("tests/thread_count_cases.json", () => {
  for (const c of threadCountFixture) {
    test(c.name, () => {
      const mapped = c.threads.map((t) => ({
        resolved: t.resolved,
        unread: Object.fromEntries(t.unread.map((m) => [m, "v1"])),
      }));
      expect(threadCounts(mapped)).toEqual(c.counts);
    });
  }
});

describe("tests/turn_cases.json", () => {
  for (const c of turnFixture) {
    test(c.id, () => {
      const events: ReadonlyArray<EventRecord> = c.events.map((ev, index) =>
        toEventRecord(
          {
            author: "user",
            revision: 1,
            ts: `2026-01-01T00:00:0${index + 1}Z`,
            attention: true,
            ...ev,
          },
          index + 1,
        ),
      );
      const threads = buildThreads(events, { within: new Map() });
      const [thread] = threads.values();
      expect(thread).toBeDefined();
      const got = exchange(thread!).map((turn) => [turn.id, turnMessage(turn)]);
      expect(got).toEqual(c.turns);
    });
  }
});
