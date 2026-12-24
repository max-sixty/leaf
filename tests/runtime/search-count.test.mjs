/* The search count follows the shared search, including partial results. */
import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "/vendor/effect-ui.js";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { PageMatchCount } from "/runtime/panel/panel-view.js";
import { PageSearch, SearchWaits } from "/runtime/annotations/composing/page-search.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";

test("the panel reports search progress, the active match, and an empty result", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(PageMatchCount, {});
    scene.shared(SearchWaits, false);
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
      [{ query: "leaf", finding: true, active: -1, matches: [] }, "…", "Searching"],
      [
        { query: "leaf", finding: true, active: 0, matches },
        "1 of 1",
        "Match 1 of 1 so far",
      ],
      [{ query: "leaf", finding: false, active: 0, matches }, "1 of 1", "Match 1 of 1"],
      [
        { query: "leaf", finding: false, active: -1, matches: [] },
        "0 of 0",
        "No matches",
      ],
    ]) {
      scene.shared(PageSearch, { open: true, ...state });
      const node = scene.get(status);
      scene.expect(status).toHaveText(text);
      assert.equal(node.attrs["aria-label"], label);
      assert.equal(node.attrs["aria-busy"], state.finding ? "true" : undefined);
    }
    // A step waiting for more matches shows on the count, where nothing else moves.
    scene.shared(PageSearch, {
      open: true,
      query: "leaf",
      finding: true,
      active: 0,
      matches,
    });
    scene.shared(SearchWaits, true);
    scene.expect(status).toHaveText("…");
    assert.equal(scene.get(status).attrs["aria-label"], "Searching");
  }).pipe(Effect.scoped, Effect.runSync));
