/* What the Errors list draws of the errors the panel hands it and where a dismissal
   moves the user (panel/errors-list.ts): each error's words and presses, what its copy
   copies of it, an ended one keeping its room, and a dismissal or an ended error under the user moving them to the
   next error's Dismiss, the one before, or the panel's way back. What a press runs and
   what a dismissal takes from the list are the panel's, and the page's details a copy
   adds as it is pressed are read in a browser (tests/browser/
   test_render_floating_panel.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "@effect/ui/testing";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { CopiesReport, ErrorsList } from "/runtime/panel/errors-list.js";
import { timeOfDay } from "/runtime/state/presence.js";
import { PresentCopy } from "/runtime/transport/copy-control.js";

const AT = Date.parse("2026-11-30T17:05:00.000Z");
const said = timeOfDay(AT);
/** @param {number} id @param {object} [facts] */
const row = (id, facts = {}) => ({
  id,
  message: `Error ${id}`,
  at: AT,
  revision: 3,
  stack: `at raised${id}`,
  press: null,
  stands: false,
  live: true,
  ...facts,
});
const rows = [row(3, { press: "Retry", stands: true }), row(2), row(1)];
/* Where the one pending focus move lands: a keyed ref is made afresh by each `at`, so
   a Command naming one matches no target by its args, and the test reads its key. */
/** @param {any} s @param {number} id */
const movesToDismiss = (s, id) =>
  s
    .expectExact(HtmlCommand.Focus)
    .check((/** @type {any} */ { pending }) =>
      assert.equal(pending[0].command.args.ref.key, `ErrorsList.dismiss[${id}]`),
    )
    .resolve(HtmlCommand.Focus, { found: true });

/** @template T @param {object} props @param {(s: any) => T} steps @returns {T} */
const story = (props, steps) =>
  Effect.gen(function* () {
    return steps(yield* Story.make(ErrorsList, props));
  }).pipe(Effect.scoped, Effect.runSync);

test("each error says what failed and when, with its presses named by it", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ErrorsList, {
      rows: [row(3, { press: "Retry", stands: true }), row(2, { live: false })],
      copies: true,
    });
    for (const id of [3, 2]) {
      // The copy copies the error, when, on which revision and from where it was raised.
      s.expectMount(
        CopiesReport({
          error: [
            `Leaf error: Error ${id}`,
            "raised: 2026-11-30T17:05:00.000Z",
            "revision: 3",
            `at raised${id}`,
          ].join("\n"),
        }),
      );
      s.expectMount(
        PresentCopy({
          className: "lf-fp-error-copy",
          label: `Copy with page details: Error ${id}, ${said}`,
          success: "Error copied",
          error: "Error not copied",
          trigger: false,
        }),
      );
    }
    s.expect(HtmlLocator.role("button", { name: `Retry: Error 3, ${said}` })).toExist();
    s.expect(HtmlLocator.role("button", { name: "Dismiss all" })).toExist();
    // An ended error keeps its room, its presses shut.
    const ended = s.get(Locator.attr("data-lf-key", "2"));
    assert.equal(ended.attrs.style, "visibility: hidden");
    s.click(HtmlLocator.role("button", { name: `Retry: Error 3, ${said}` }));
    s.emitted({ _tag: "Pressed", id: 3 });
  }).pipe(Effect.scoped, Effect.runSync));

test("a dismissal moves the user to the next error's Dismiss, else the one before", () =>
  story({ rows, copies: false }, (s) => {
    s.send({ _tag: "PressedDismiss", id: 2 });
    s.emitted({ _tag: "Dismissed", id: 2 });
    movesToDismiss(s, 1);
    s.send({ _tag: "PressedDismiss", id: 1 });
    s.emitted({ _tag: "Dismissed", id: 1 });
    movesToDismiss(s, 2);
  }));

test("the last dismissal, and Dismiss all, hand the user to the panel's way back", () =>
  story({ rows: [row(1)], copies: false }, (s) => {
    s.send({ _tag: "PressedDismiss", id: 1 });
    s.emitted({ _tag: "RequestedBack" });
    s.emitted({ _tag: "Dismissed", id: 1 });
    s.send({ _tag: "PressedDismissAll" });
    s.emitted({ _tag: "RequestedBack" });
    s.emitted({ _tag: "Dismissed", id: null });
  }));

test("an error that ends under the user moves them on as a dismissal does", () =>
  story({ rows: [row(2), row(1, { live: false })], copies: false }, (s) => {
    s.send({ _tag: "Cleared", id: 1 });
    movesToDismiss(s, 2);
  }));
