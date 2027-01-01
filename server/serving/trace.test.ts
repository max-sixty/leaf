/** What a browser can read of a page's private trace (`GET /api/trace`). */
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import {
  activatedPage,
  inDirectory,
  servePage,
  servePreview,
  servingLayer,
} from "./serving-test-helpers";

const jsonl = (...rows: ReadonlyArray<object>) =>
  rows.map((row) => `${JSON.stringify(row)}\n`).join("");

const stretch = (sequence: number, ts: string) => ({
  type: "on_screen",
  ts,
  observed_at: ts,
  ms: 4000,
  last_input_ms: 1000,
  passages: [{ words: "0123456789abcdef", ms: 4000 }],
  focused: true,
  // What no view reads.
  revision: 1,
  sequence,
  source: "client",
  tab: "t1",
});
const moved = (ts: string) => ({
  type: "activity",
  ts,
  presence: "here",
  state: "idle",
  step: null,
  turn_opened: "2026-01-01T12:00:00.000Z",
  turn_closed: "2026-01-01T12:10:00.000Z",
  failed: "rate_limit",
  session: "private-session",
  model: "private-model",
  source: "server",
});
const exited = (ts: string) => ({
  type: "server_exit",
  ts,
  reason: "stopped",
  detail: "private-detail",
  source: "server",
});
const read = (row: object, ...fields: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(row).filter(([name]) => fields.includes(name)));

it.live("answers in order with the rows a view reads, and nothing else", () =>
  inDirectory(servingLayer, (dir) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pageDir = yield* activatedPage(dir);
      const first = stretch(1, "2026-01-01T00:00:00Z");
      const second = moved("2026-01-02T00:00:00Z");
      const third = exited("2026-01-03T00:00:00Z");
      // A full trace keeps what was nothing.
      const last = { ...stretch(2, "2026-01-04T00:00:00Z"), last_input_ms: null };
      const click = { type: "click", source: "client", tab: "t1", sequence: 9 };
      const code = { type: "code", source: "server", worktree: "/private" };
      yield* fs.makeDirectory(`${pageDir}/observations`, { recursive: true });
      // An archive of kept rows is named for when its file was last written, so the
      // archives' names don't say their rows' order.
      yield* fs.writeFile(
        `${pageDir}/observations/20260101T000000Z-aaaaaaaa.jsonl.gz`,
        Bun.gzipSync(jsonl(third, { ...click, ts: third.ts })),
      );
      yield* fs.writeFile(
        `${pageDir}/observations/20260105T000000Z-bbbbbbbb.kept.jsonl.gz`,
        Bun.gzipSync(jsonl(first, second, { ...code, ts: second.ts })),
      );
      // The live file repeats a row a browser sent twice.
      yield* fs.writeFileString(`${pageDir}/observations.jsonl`, jsonl(last, first));

      const shown = [
        "type",
        "ts",
        "observed_at",
        "ms",
        "last_input_ms",
        "focused",
        "passages",
      ];
      const { get } = yield* servePage(pageDir);
      const answer = yield* get("/api/trace");
      expect(answer.status).toBe(200);
      expect(yield* Effect.promise(() => answer.json())).toEqual([
        read(first, ...shown),
        read(
          second,
          ...["type", "ts", "presence", "state", "step", "turn_closed", "failed"],
        ),
        read(third, "type", "ts", "reason"),
        read(last, ...shown),
      ]);

      const preview = yield* servePreview(pageDir);
      expect((yield* preview.get("/api/trace")).status).toBe(404);
    }),
  ),
);
