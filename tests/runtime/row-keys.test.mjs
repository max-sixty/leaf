/** The same keys drawn on each row of a list, each with its own `key` (`withKeys`). */
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import RowKeysProbe from "../fixtures/widgets/row-keys-probe.ts";
import { sceneTest } from "./effect-test.mjs";

test("a list's rows each draw the same keys", () => {
  sceneTest(RowKeysProbe, { id: "probe", attrs: {}, children: [] }, (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, false);
    s.expect(HtmlLocator.role("button")).toHaveCount(3);
  });
});
