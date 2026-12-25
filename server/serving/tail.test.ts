/**
 * Prototype-safe diffing tests for `server/serving/tail.ts`: objects holding own
 * `Object.prototype` keys (`__proto__`, `constructor`, `toString`,
 * `hasOwnProperty`) must hash, add, modify, and delete cleanly both at the top
 * level and inside named list items.
 */
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { type TailPatchOp, makeTailStore } from "./tail";

const ownObject = (
  entries: ReadonlyArray<readonly [string, unknown]>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
};

const stateWithValue = (seq: number, value: Record<string, unknown>) => ({
  now: "2026-09-19T12:00:00+00:00",
  data: { version: "0000000000000000", sources: {} },
  browser: {
    basis: { through_seq: seq },
    value,
    questions: [{ id: "widget:typed", answer: { value } }],
  },
  events: [{ id: `e${seq}`, seq }],
});

const basisKey = (state: Readonly<Record<string, unknown>>): string =>
  (state["browser"] as { readonly basis: { readonly key: string } }).basis.key;

describe("server/serving/tail prototype-key safety", () => {
  for (const key of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ] as const) {
    it(`adds, modifies, and deletes own "${key}" key across objects and list items`, async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* makeTailStore();

          const initial = yield* store.formatDelivery(stateWithValue(1, {}));
          const key1 = basisKey(initial);

          // 1. Add own key on both a plain object and a named list item
          const added = ownObject([[key, { n: 1 }]]);
          const addTail = yield* store.formatDelivery(stateWithValue(2, added), {
            heldBasis: key1,
          });
          expect(addTail["since"]).toEqual({ key: key1 });
          const addPatch = addTail["patch"] as ReadonlyArray<TailPatchOp>;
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

          const key2 = (
            addPatch.find(
              (op) =>
                "value" in op &&
                op.at.length === 3 &&
                op.at[0] === "browser" &&
                op.at[1] === "basis" &&
                op.at[2] === "key",
            ) as { readonly value: string }
          ).value;
          expect(key2).not.toBe(key1);

          // 2. Modify nested field under own key
          const modified = ownObject([[key, { n: 2 }]]);
          const modTail = yield* store.formatDelivery(stateWithValue(3, modified), {
            heldBasis: key2,
          });
          expect(modTail["since"]).toEqual({ key: key2 });
          const modPatch = modTail["patch"] as ReadonlyArray<TailPatchOp>;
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

          const key3 = (
            modPatch.find(
              (op) =>
                "value" in op &&
                op.at.length === 3 &&
                op.at[0] === "browser" &&
                op.at[1] === "basis" &&
                op.at[2] === "key",
            ) as { readonly value: string }
          ).value;
          expect(key3).not.toBe(key2);

          // 3. Delete own key back to `{}`
          const delTail = yield* store.formatDelivery(stateWithValue(4, {}), {
            heldBasis: key3,
          });
          expect(delTail["since"]).toEqual({ key: key3 });
          const delPatch = delTail["patch"] as ReadonlyArray<TailPatchOp>;
          expect(delPatch).toContainEqual({
            at: ["browser", "value", key],
          });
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
