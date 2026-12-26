/**
 * Prototype-safe diffing tests for `server/serving/tail.ts`: own
 * `Object.prototype` keys (`__proto__`, `constructor`, `toString`,
 * `hasOwnProperty`) add, modify, and delete cleanly in objects and list items.
 */
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { type TailPatchOp, makeTailStore } from "./tail";

const withOwnKey = (key: string, value: unknown): Record<string, unknown> =>
  Object.defineProperty({}, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });

const reading = (seq: number, value: Record<string, unknown>) => ({
  now: "2026-09-19T12:00:00+00:00",
  data: { version: "0000000000000000", sources: {} },
  browser: {
    basis: { through_seq: seq },
    value,
    questions: [{ id: "widget:typed", answer: { value } }],
  },
  events: [{ id: `e${seq}`, seq }],
});

const patchKey = (patch: ReadonlyArray<TailPatchOp>): string =>
  (
    patch.find((op) => "value" in op && op.at.join(".") === "browser.basis.key") as {
      readonly value: string;
    }
  ).value;

describe("server/serving/tail prototype-key safety", () => {
  for (const key of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ] as const) {
    it(`adds, modifies, and deletes own "${key}" key`, async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* makeTailStore();
          const first = yield* store.formatDelivery(reading(1, {}));
          const key1 = (
            first["browser"] as { readonly basis: { readonly key: string } }
          ).basis.key;

          const step = (
            seq: number,
            value: Record<string, unknown>,
            heldBasis: string,
          ) =>
            store
              .formatDelivery(reading(seq, value), { heldBasis })
              .pipe(Effect.map((res) => res["patch"] as ReadonlyArray<TailPatchOp>));

          const addPatch = yield* step(2, withOwnKey(key, { n: 1 }), key1);
          expect(addPatch).toContainEqual({
            at: ["browser", "value", key],
            value: { n: 1 },
          });
          expect(addPatch).toContainEqual({
            at: ["browser", "questions"],
            by: "id",
            changed: [
              ["widget:typed", [{ at: ["answer", "value", key], value: { n: 1 } }]],
            ],
          });

          const modPatch = yield* step(
            3,
            withOwnKey(key, { n: 2 }),
            patchKey(addPatch),
          );
          expect(modPatch).toContainEqual({
            at: ["browser", "value", key, "n"],
            value: 2,
          });
          expect(modPatch).toContainEqual({
            at: ["browser", "questions"],
            by: "id",
            changed: [
              ["widget:typed", [{ at: ["answer", "value", key, "n"], value: 2 }]],
            ],
          });

          const delPatch = yield* step(4, {}, patchKey(modPatch));
          expect(delPatch).toContainEqual({ at: ["browser", "value", key] });
          expect(delPatch).toContainEqual({
            at: ["browser", "questions"],
            by: "id",
            changed: [["widget:typed", [{ at: ["answer", "value", key] }]]],
          });
        }),
      );
    });
  }
});
