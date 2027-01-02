/**
 * Prototype-safe diffing tests for `server/serving/delta.ts`: own
 * `Object.prototype` keys (`__proto__`, `constructor`, `toString`,
 * `hasOwnProperty`) add, modify, and delete cleanly in objects and list items.
 */
import { describe, expect, it } from "vitest";
import { makeDeltaStore } from "./delta";
import type { ServedChange } from "./served-state";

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

const patchKey = (patch: ReadonlyArray<ServedChange>): string =>
  (
    patch.find((op) => "value" in op && op.at.join(".") === "browser.basis.key") as {
      readonly value: string;
    }
  ).value;

describe("server/serving/delta prototype-key safety", () => {
  for (const key of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ] as const) {
    it(`adds, modifies, and deletes own "${key}" key`, () => {
      const store = makeDeltaStore();
      const first = store.formatDelivery(reading(1, {}));
      const key1 = (first["browser"] as { readonly basis: { readonly key: string } })
        .basis.key;

      const step = (seq: number, value: Record<string, unknown>, stateKey: string) =>
        store.formatDelivery(reading(seq, value), { stateKey })[
          "patch"
        ] as ReadonlyArray<ServedChange>;

      const addPatch = step(2, withOwnKey(key, { n: 1 }), key1);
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

      const modPatch = step(3, withOwnKey(key, { n: 2 }), patchKey(addPatch));
      expect(modPatch).toContainEqual({
        at: ["browser", "value", key, "n"],
        value: 2,
      });
      expect(modPatch).toContainEqual({
        at: ["browser", "questions"],
        by: "id",
        changed: [["widget:typed", [{ at: ["answer", "value", key, "n"], value: 2 }]]],
      });

      const delPatch = step(4, {}, patchKey(modPatch));
      expect(delPatch).toContainEqual({ at: ["browser", "value", key] });
      expect(delPatch).toContainEqual({
        at: ["browser", "questions"],
        by: "id",
        changed: [["widget:typed", [{ at: ["answer", "value", key] }]]],
      });
    });
  }
});
