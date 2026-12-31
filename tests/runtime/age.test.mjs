/* `lf-age` (browser/runtime/age.js): the age it shows in place of the words its author
   wrote, as the clock ticks and its moment changes. The clock time its tooltip says is
   the browser test's (tests/e2e/browser/controls/previews.spec.ts). */
import assert from "node:assert/strict";
import { after } from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Effect } from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import { AgeElement } from "/runtime/age.js";
import { agoAt, ServerClock } from "/runtime/state/clock.js";
import { effectTest } from "./effect-test.mjs";

// `<lf-age>` is a document custom element, defined once per document.
const ageScope = openLayer(AgeElement);
after(() => ageScope.close());

const NOW = Date.parse("2026-11-24T18:05:00Z");
const tick = (serverClock) =>
  serverClock.tickClock((message) => {
    throw new Error(String(message));
  });
/** @param {string} markup */
const drawn = (markup) => {
  const holder = document.createElement("div");
  holder.innerHTML = markup;
  document.body.append(holder);
  const age = holder.querySelector("lf-age");
  // The words it draws, without the zero-width no-break space that leads them.
  return { holder, age, shows: () => age.shadowRoot.textContent.trim() };
};
// An age draws a change in Effect UI's flush, a microtask after the change.
const flushed = Effect.promise(() => Promise.resolve());

effectTest(
  "an age stands in place of its author's words and follows the clock",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      yield* TestClock.setTime(NOW);
      tick(serverClock);
      const { holder, age, shows } = drawn(
        '<p>Ran <lf-age datetime="2026-11-24T18:05:00Z">24 Nov, 18:05 UTC</lf-age>.</p>',
      );
      t.after(() => holder.remove());
      // The age is drawn apart from the author's words, which stay the page's own.
      assert.equal(shows(), "just now");
      assert.equal(age.textContent, "24 Nov, 18:05 UTC");
      assert.equal(age.shadowRoot.querySelector("slot"), null);

      yield* TestClock.setTime(NOW + 40_000);
      tick(serverClock);
      yield* flushed;
      assert.equal(shows(), "just now");
      yield* TestClock.setTime(NOW + 60_000);
      tick(serverClock);
      yield* flushed;
      assert.equal(shows(), "1m ago");
      // Every age reads one wording.
      assert.equal(shows(), agoAt("2026-11-24T18:05:00Z", NOW + 60_000));

      // Another moment shows in the flush that follows, without waiting for a tick.
      age.setAttribute("datetime", "2026-11-24T15:06:00Z");
      yield* flushed;
      assert.equal(shows(), "3h ago");
      // A moment it can't read shows no age.
      for (const moment of ["yesterday", null]) {
        if (moment === null) age.removeAttribute("datetime");
        else age.setAttribute("datetime", moment);
        yield* flushed;
        assert.equal(shows(), "");
      }
    }),
  { layer: ServerClock.layer },
);

effectTest(
  "an age put back in the page reads the clock again",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      yield* TestClock.setTime(NOW);
      tick(serverClock);
      const { holder, age, shows } = drawn(
        '<lf-age datetime="2026-11-24T18:05:00Z"></lf-age>',
      );
      t.after(() => holder.remove());
      assert.equal(shows(), "just now");
      age.remove();
      yield* flushed;
      yield* TestClock.setTime(NOW + 5 * 60_000);
      tick(serverClock);
      holder.append(age);
      assert.equal(shows(), "5m ago");
    }),
  { layer: ServerClock.layer },
);
