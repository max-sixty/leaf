/* The search count follows the shared search. */
import test from "node:test";
import assert from "node:assert/strict";
import { HtmlLocator } from "effect/ui/html/testing";
import { PageMatchCount } from "/runtime/panel/panel-view.js";
import { PageSearch } from "/runtime/annotations/composing/page-search.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";
import { sceneTest } from "./effect-test.mjs";

test("the panel reports the active match, and an empty result", () =>
  sceneTest(PageMatchCount, {}, (scene) => {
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
  }));
