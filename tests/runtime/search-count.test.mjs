/* The search count follows the shared search. */
import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "/vendor/effect-ui.js";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { PageMatchCount } from "/runtime/panel/panel-view.js";
import { PageSearch } from "/runtime/annotations/composing/page-search.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";

test("the panel reports the active match, and an empty result", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(PageMatchCount, {});
    const status = HtmlLocator.role("status");
    const matches = [
      new StaticRange({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 0,
      }),
    ];
    for (const [state, text, label] of [
      [EMPTY_PAGE_SEARCH, "", undefined],
      [{ query: "leaf", active: 0, matches }, "1 of 1", "Match 1 of 1"],
      [{ query: "leaf", active: -1, matches: [] }, "0 of 0", "No matches"],
    ]) {
      scene.shared(PageSearch, { open: true, ...state });
      scene.expect(status).toHaveText(text);
      assert.equal(scene.get(status).attrs["aria-label"], label);
    }
  }).pipe(Effect.scoped, Effect.runSync));
