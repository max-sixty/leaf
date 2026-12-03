import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";
import {
  Clock,
  ago,
  agoWith,
  shortAgo,
  shortAgoWith,
  atClock,
  clockTime,
  clockValue,
  observeServerNow,
  saidAt,
  tickClock,
} from "../../browser/runtime/state/presence.js";
import { documentRuntime } from "../../browser/runtime/base/effect-runtime.js";
import { mirrored, readAtom } from "../../browser/runtime/base/state-atom.js";
import { effect } from "/vendor/signals-core.js";

const before = (ms) => new Date(Date.now() - ms).toISOString();
const MINUTE = 60 * 1000;

test("an element removed by another clock render stays disconnected", async () => {
  let clock = 0;
  const calls = { first: 0, second: 0 };
  let second;
  class ClockElement extends HTMLElement {
    #stop = null;
    connectedCallback() {
      this.#stop ??= effect(() => {
        if (!this.isConnected) return;
        this.draw();
      });
    }
    disconnectedCallback() {
      this.#stop?.();
      this.#stop = null;
    }
  }
  customElements.define(
    "leaf-first-clock",
    class extends ClockElement {
      draw() {
        calls.first += 1;
        clockValue(() => clock);
        if (calls.first > 1) second.remove();
      }
    },
  );
  customElements.define(
    "leaf-second-clock",
    class extends ClockElement {
      draw() {
        calls.second += 1;
        clockValue(() => clock);
      }
    },
  );
  const first = document.createElement("leaf-first-clock");
  second = document.createElement("leaf-second-clock");
  document.body.append(first, second);
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  try {
    await settle();
    for (let round = 0; round < 2; round += 1) {
      clock += 1;
      await tickClock((message) => {
        throw new Error(message);
      });
      await settle();
    }
    assert.deepEqual(calls, { first: 3, second: 1 });
  } finally {
    first.remove();
    second.remove();
  }
});

test("the sentence and compact elapsed readings name the same figure", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-03T12:00:00Z") });
  // Ninety minutes rounds to two hours in both, where a floor put "1h" beside "2h ago";
  // and the rounded figure picks the unit, so the minute before an hour reads "1h",
  // where it read "60m".
  for (const [elapsed, compact] of [
    [10 * 1000, "now"],
    [5 * MINUTE, "5m"],
    [59 * MINUTE + 40 * 1000, "1h"],
    [90 * MINUTE, "2h"],
    [89 * MINUTE, "1h"],
    [23 * 60 * MINUTE + 40 * MINUTE, "1d"],
    [36 * 60 * MINUTE, "2d"],
  ]) {
    const ts = before(elapsed);
    assert.equal(shortAgo(ts), compact);
    assert.equal(ago(ts), compact === "now" ? "just now" : `${compact} ago`);
  }
  // A timestamp that names no moment has no age.
  for (const ts of ["", null, "yesterday", "1795543200000"]) {
    assert.equal(ago(ts), "");
    assert.equal(shortAgo(ts), "");
  }
});

// Dates and times read as the reader's platform writes them, so these cases hold where
// the platform reads American English, as Node does under an en_US locale.
const american = Intl.DateTimeFormat().resolvedOptions().locale === "en-US";
const platform = { skip: !american && "the platform doesn't read American English" };

test("an age's preview says its clock time in the reader's own zone", platform, (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    process.env.TZ = zone;
  });
  process.env.TZ = "America/Los_Angeles";
  assert.equal(clockTime("2026-08-15T21:02:00Z"), "Sat, Aug 15, 2026, 2:02 PM PT");
  // The zone as the platform names it where it has no initials.
  process.env.TZ = "Europe/London";
  assert.equal(
    clockTime("2026-08-15T08:05:00Z"),
    "Sat, Aug 15, 2026, 9:05 AM United Kingdom Time",
  );
  assert.equal(clockTime(null), "");
});

test(
  "a message says how long ago within the hour, then its time and day",
  platform,
  (t) => {
    const zone = process.env.TZ;
    t.after(() => {
      process.env.TZ = zone;
    });
    process.env.TZ = "America/Los_Angeles";
    // Sunday 15 November 2026, 7:20 PM in Los Angeles.
    const said = (/** @type {string} */ ts) =>
      atClock(Date.parse("2026-11-16T03:20:00Z"), () => saidAt(readAtom, ts));
    assert.deepEqual(said("2026-11-16T03:19:40Z"), { day: "", time: "just now" });
    assert.deepEqual(said("2026-11-16T03:08:00Z"), { day: "", time: "12m ago" });
    assert.deepEqual(said("2026-11-16T02:21:00Z"), { day: "", time: "59m ago" });
    // From the hour, an age would round, so the message says its time.
    assert.deepEqual(said("2026-11-16T02:20:00Z"), { day: "", time: "6:20 PM" });
    assert.deepEqual(said("2026-11-14T23:35:00Z"), {
      day: "Yesterday",
      time: "3:35 PM",
    });
    // The day is the reader's: 07:59 UTC on the 15th is still the 14th in Los Angeles.
    assert.deepEqual(said("2026-11-15T07:59:00Z"), {
      day: "Yesterday",
      time: "11:59 PM",
    });
    assert.deepEqual(said("2026-11-13T23:29:00Z"), { day: "Nov 13", time: "3:29 PM" });
    assert.deepEqual(said("2025-11-15T23:29:00Z"), {
      day: "Nov 15, 2025",
      time: "3:29 PM",
    });
    // A moment the browser's clock puts ahead of the server's is just now.
    assert.deepEqual(said("2026-11-16T03:21:00Z"), { day: "", time: "just now" });
    assert.equal(said(""), null);
  },
);

test("Clock updates on server calibration as well as ticks, ignores atClock pins, and isolates calibration errors", async (t) => {
  const base = Date.parse("2026-11-16T00:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: base });
  const seen = [];
  const stop = documentRuntime.registry.subscribe(Clock.atom, (now) => seen.push(now), {
    immediate: true,
  });
  try {
    // Reading Clock.atom inside atClock must not pin the shared atom to preview time.
    const duringPin = atClock(123, () => documentRuntime.registry.get(Clock.atom));
    assert.notEqual(duringPin, 123);
    assert.notEqual(documentRuntime.registry.get(Clock.atom), 123);

    observeServerNow("2026-11-16T00:05:00Z");
    assert.equal(seen.at(-1), base + 5 * MINUTE);
    t.mock.timers.tick(MINUTE);
    await tickClock((message) => {
      throw new Error(message);
    });
    assert.equal(seen.at(-1), base + 6 * MINUTE);

    // Skew readings that jitter across a rounding boundary wake no atom reader.
    const skewed = (ms) =>
      observeServerNow(new Date(Date.now() + 5 * MINUTE + ms).toISOString());
    skewed(499);
    const before = seen.length;
    skewed(501);
    skewed(499);
    skewed(501);
    assert.equal(seen.length, before);

    // Skew that drifts a little each reading wakes them once it is a second from the
    // skew they last read.
    skewed(700);
    skewed(999);
    assert.equal(seen.length, before);
    skewed(1000);
    assert.equal(seen.length, before + 1);
    assert.equal(seen.at(-1), Date.now() + 5 * MINUTE + 1000);

    // A failing subscriber on calibration is isolated through reportError.
    const reported = [];
    const bad = documentRuntime.registry.subscribe(Clock.atom, () => {
      throw new Error("clock selector broke");
    });
    try {
      observeServerNow("2026-11-16T00:10:00Z", (error, context) =>
        reported.push([
          error instanceof Error ? error.message : String(error),
          context,
        ]),
      );
      assert.deepEqual(reported, [
        ["clock selector broke", "clock calibration failed"],
      ]);
    } finally {
      bad();
    }
  } finally {
    stop();
    observeServerNow(new Date(Date.now()).toISOString());
  }
});

// A message past the hour by a clock the server later corrects says its age again once
// the correction puts it back within the hour.
test("a message's words follow a calibration that puts it back within the hour", async (t) => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const base = Date.parse("2026-11-16T12:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: base });
  // Said 50 minutes ago by the server, whose clock runs 15 minutes behind this one.
  const ts = new Date(base - 65 * MINUTE).toISOString();
  observeServerNow(new Date(base).toISOString());
  const words = Atom.make((get) => saidAt(get, ts));
  let latest;
  const stop = documentRuntime.registry.subscribe(words, (said) => (latest = said), {
    immediate: true,
  });
  // A Preact reader, as the margin card is until its presenter reads through `get`.
  let mirroredTime;
  const stopMirror = effect(() => {
    mirroredTime = saidAt(mirrored, ts)?.time;
  });
  try {
    assert.doesNotMatch(latest.time, /ago$/);
    assert.equal(mirroredTime, latest.time);
    observeServerNow(new Date(base - 15 * MINUTE).toISOString());
    assert.deepEqual(latest, { day: "", time: "50m ago" });
    assert.equal(mirroredTime, "50m ago");
  } finally {
    stop();
    stopMirror();
    observeServerNow(new Date(Date.now()).toISOString());
  }
});

// A reading made at a moment already past says the same age whether it reads through an
// atom or a Preact reader's mirror.
test("a reading at a past moment says one age through either reader", () => {
  const ts = before(50 * MINUTE);
  const at = Date.now() - 45 * MINUTE;
  /** @param {import("../../browser/runtime/base/state-atom.js").AtomRead} get */
  const read = (get) =>
    atClock(at, () => [agoWith(get, ts), shortAgoWith(get, ts), saidAt(get, ts)]);
  assert.deepEqual(read(readAtom), ["5m ago", "5m", { day: "", time: "5m ago" }]);
  assert.deepEqual(read(mirrored), read(readAtom));
});

// An atom built inside a reading at a past moment follows the clock once the pin is gone.
test("an atom first read at a past moment follows the clock after", async (t) => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const base = Date.parse("2026-11-16T12:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: base });
  const ts = new Date(base - 5 * MINUTE).toISOString();
  const words = Atom.make((get) => agoWith(get, ts));
  let latest;
  const stop = atClock(base - 4 * MINUTE, () =>
    documentRuntime.registry.subscribe(words, (said) => (latest = said), {
      immediate: true,
    }),
  );
  try {
    assert.equal(latest, "1m ago");
    t.mock.timers.tick(2 * MINUTE);
    await tickClock((message) => {
      throw new Error(message);
    });
    assert.equal(latest, "7m ago");
  } finally {
    stop();
  }
});
