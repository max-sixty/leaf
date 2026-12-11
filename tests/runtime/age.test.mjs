/* `lf-age` (browser/runtime/age.js): the age it shows in place of the words its author
   wrote, as the clock ticks and its moment changes, and the clock time it previews. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { agoAt, clockTime, tickClock } from "/runtime/state/presence.js";

const NOW = Date.parse("2026-11-24T18:05:00Z");
const tick = () =>
  tickClock((message) => {
    throw new Error(message);
  });
// Each age is a root of its own, which draws in Effect UI's flush, a microtask after
// what changed it.
const flushed = () =>
  new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
/** @param {string} markup */
const drawn = async (markup) => {
  const holder = document.createElement("div");
  holder.innerHTML = markup;
  document.body.append(holder);
  await flushed();
  const age = holder.querySelector("lf-age");
  // The words it draws, without the zero-width no-break space that leads them.
  return { holder, age, shows: () => age.shadowRoot.textContent.trim() };
};

test("an age stands in place of its author's words and follows the clock", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  await tick();
  const { holder, age, shows } = await drawn(
    '<p>Ran <lf-age datetime="2026-11-24T18:05:00Z">24 Nov, 18:05 UTC</lf-age>.</p>',
  );
  t.after(() => holder.remove());
  // The age is drawn apart from the author's words, which stay the page's own.
  assert.equal(shows(), "just now");
  assert.equal(age.textContent, "24 Nov, 18:05 UTC");
  assert.equal(age.shadowRoot.querySelector("slot"), null);

  t.mock.timers.setTime(NOW + 40_000);
  await tick();
  await flushed();
  assert.equal(shows(), "just now");
  t.mock.timers.setTime(NOW + 60_000);
  await tick();
  await flushed();
  assert.equal(shows(), "1m ago");
  // Every age reads one wording.
  assert.equal(shows(), agoAt("2026-11-24T18:05:00Z", NOW + 60_000));

  // Another moment shows in the flush that follows, without waiting for a tick.
  age.setAttribute("datetime", "2026-11-24T15:06:00Z");
  await flushed();
  assert.equal(shows(), "3h ago");
  // A moment it can't read shows no age.
  for (const moment of ["yesterday", null]) {
    if (moment === null) age.removeAttribute("datetime");
    else age.setAttribute("datetime", moment);
    await flushed();
    assert.equal(shows(), "");
  }
});

test("an age put back in the page reads the clock again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  await tick();
  const { holder, age, shows } = await drawn(
    '<lf-age datetime="2026-11-24T18:05:00Z"></lf-age>',
  );
  t.after(() => holder.remove());
  assert.equal(shows(), "just now");
  age.remove();
  await flushed();
  t.mock.timers.setTime(NOW + 5 * 60_000);
  await tick();
  holder.append(age);
  await flushed();
  assert.equal(shows(), "5m ago");
});

test("an age previews the clock time of its moment, as every age does", async (t) => {
  const { holder, age } = await drawn(
    '<lf-age datetime="2026-08-15T21:02:00Z"></lf-age>',
  );
  t.after(() => holder.remove());
  const said = clockTime("2026-08-15T21:02:00Z");
  assert.notEqual(said, "");
  assert.deepEqual(age.lfPreview("pointer"), { name: said });
  age.removeAttribute("datetime");
  assert.equal(age.lfPreview("pointer"), null);
});
