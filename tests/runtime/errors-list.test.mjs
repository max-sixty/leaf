/* What the Errors list draws of the errors the panel hands it (panel/errors-list.ts):
   each error's words and presses, what its copy copies, and an ended one keeping its
   room. What a press runs, what a dismissal takes from the list and where the user
   lands as a row goes are the panel's (tests/browser/test_render_floating_panel.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { errorsListView } from "/runtime/panel/errors-list.js";
import { PanelEvents } from "/runtime/panel/panel-events.js";
import { timeOfDay } from "/runtime/state/clock.js";
import { PresentCopy } from "/runtime/transport/copy-control.js";

const ErrorsList = Html.component({
  name: "ErrorsListTestHost",
  props: Schema.Record(Schema.String, Schema.Unknown),
  model: Schema.Struct({}),
  message: PanelEvents,
  events: PanelEvents,
}).make({
  init: () => ({}),
  update: ($, event) => $.emit(event),
  view: (h) => errorsListView(h, h.props, (event) => event),
});

const AT = Date.parse("2026-11-30T17:05:00.000Z");
const said = timeOfDay(AT);
/** @param {number} id @param {object} [facts] */
const row = (id, { press = null, ...facts } = {}) => ({
  error: {
    id,
    message: `Error ${id}`,
    at: AT,
    revision: 3,
    stack: `at raised${id}`,
    press,
  },
  stands: false,
  live: true,
  ...facts,
});

test("each error says what failed and when, with its presses named by it", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ErrorsList, {
      rows: [
        row(3, { press: { action: "retry" }, stands: true }),
        row(2, { live: false }),
      ],
      details: "Page version",
    });
    for (const id of [3, 2]) {
      const expected = [
        `Leaf error: Error ${id}`,
        "raised: 2026-11-30T17:05:00.000Z",
        "revision: r3",
        `at raised${id}`,
        "",
        "Page version",
      ].join("\n");
      // The copy copies the error, when, on which revision and from where it was
      // raised, then the page's details.
      s.expectMount(
        PresentCopy({
          value: expected,
          success: "Error copied",
          error: "Error not copied",
        }),
      );
      s.expect(
        HtmlLocator.role("button", {
          name: `Copy with page details: Error ${id}, ${said}`,
        }),
      ).toExist();
    }
    s.expect(HtmlLocator.role("button", { name: `Retry: Error 3, ${said}` })).toExist();
    s.expect(HtmlLocator.role("button", { name: "Dismiss all" })).toExist();
    // An ended error keeps its room, its presses shut.
    const ended = s.get(Locator.attr("data-lf-key", "2"));
    assert.equal(ended.attrs.style, "visibility: hidden");
    s.click(HtmlLocator.role("button", { name: `Retry: Error 3, ${said}` }));
    s.emitted({ _tag: "PressedError", id: 3 });
    s.click(HtmlLocator.role("button", { name: `Dismiss: Error 3, ${said}` }));
    s.emitted({ _tag: "DismissedError", id: 3 });
    s.click(HtmlLocator.role("button", { name: "Dismiss all" }));
    s.emitted({ _tag: "DismissedError", id: null });
  }).pipe(Effect.scoped, Effect.runSync));
