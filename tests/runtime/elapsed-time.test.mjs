import assert from "node:assert/strict";
import process from "node:process";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Effect } from "/vendor/effect-ui.js";
import {
  Clock,
  ServerClock,
  ago,
  agoAt,
  shortAgo,
  namesMoment,
  Said,
} from "../../browser/runtime/state/clock.js";
import { clockTime } from "../../browser/runtime/lib/clock-time.js";
import { documentRuntime } from "../../browser/runtime/base/effect-runtime.js";
import { readAtom } from "../../browser/runtime/base/state-atom.js";
import { effectTest } from "./effect-test.mjs";

const MINUTE = 60 * 1000;
// The clock's tick, which an atom reading of the clock reads the time at.
const tick = (serverClock) =>
  serverClock.tickClock((message) => {
    throw new Error(String(message));
  });
const clockTest = (name, body, options) =>
  effectTest(name, body, { ...options, layer: ServerClock.layer });

clockTest("the sentence and compact elapsed readings name the same figure", () =>
  Effect.gen(function* () {
    const serverClock = yield* ServerClock;
    const now = Date.parse("2026-10-03T12:00:00Z");
    yield* TestClock.setTime(now);
    tick(serverClock);
    const before = (ms) => new Date(now - ms).toISOString();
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
      assert.equal(shortAgo(readAtom, ts), compact);
      assert.equal(
        ago(readAtom, ts),
        compact === "now" ? "just now" : `${compact} ago`,
      );
    }
    // A timestamp that names no moment has no age.
    for (const ts of ["", null, "yesterday", "1795543200000"]) {
      assert.equal(ago(readAtom, ts), "");
      assert.equal(shortAgo(readAtom, ts), "");
    }
  }),
);

// Dates and times read as the reader's platform writes them, so these cases hold where
// the platform reads American English, as Bun does under an en_US locale.
const american = Intl.DateTimeFormat().resolvedOptions().locale === "en-US";
const platform = { skip: !american && "the platform doesn't read American English" };

clockTest(
  "sentence ages switch to calendar dates at 30 days while compact ages stay elapsed",
  (t) =>
    Effect.gen(function* () {
      const zone = process.env.TZ;
      t.after(() => {
        process.env.TZ = zone;
      });
      process.env.TZ = "America/Los_Angeles";
      const serverClock = yield* ServerClock;
      const now = Date.parse("2026-10-03T18:00:00Z");
      yield* TestClock.setTime(now);
      tick(serverClock);
      // 29 days stays relative; at 30 days `ago` / `agoAt` switch to `dayWords`
      // ("Sep 3", or "Nov 15, 2025" in a prior year), while `shortAgo` keeps the
      // compact elapsed figure for duration slots ("the longest for 30d").
      const sameYear = "2026-09-03T18:00:00Z";
      const priorYear = "2025-11-15T23:29:00Z";
      assert.equal(ago(readAtom, "2026-09-04T18:00:00Z"), "29d ago");
      assert.equal(shortAgo(readAtom, "2026-09-04T18:00:00Z"), "29d");
      assert.equal(ago(readAtom, sameYear), "Sep 3");
      assert.equal(shortAgo(readAtom, sameYear), "30d");
      assert.equal(agoAt(sameYear, now), "Sep 3");
      assert.equal(ago(readAtom, priorYear), "Nov 15, 2025");
      assert.equal(shortAgo(readAtom, priorYear), "322d");
      assert.equal(agoAt(priorYear, now), "Nov 15, 2025");
    }),
  platform,
);

clockTest(
  "a date counts the reader's own days, through midnight and past a month",
  (t) =>
    Effect.gen(function* () {
      const zone = process.env.TZ;
      t.after(() => {
        process.env.TZ = zone;
      });
      process.env.TZ = "America/Los_Angeles";
      const serverClock = yield* ServerClock;
      // Sunday 10 January, 11:59 PM in Los Angeles, already Monday in UTC.
      const night = Date.parse("2027-01-11T07:59:00Z");
      const reads = (/** @type {string} */ ts) => ago(readAtom, ts);
      yield* TestClock.setTime(night);
      tick(serverClock);
      assert.equal(reads("2027-01-09"), "yesterday");
      assert.equal(reads("2027-01-10"), "today");
      assert.equal(reads("2027-01-11"), "tomorrow");
      assert.equal(reads("2027-01-30"), "in 20 days");
      yield* TestClock.setTime(night + MINUTE);
      tick(serverClock);
      assert.equal(reads("2027-01-10"), "yesterday");
      assert.equal(reads("2027-01-11"), "today");
      assert.equal(reads("2027-01-30"), "in 19 days");
      assert.equal(reads("2026-11-02"), "70 days ago");
      // Over the change to summer time, a day is an hour short.
      assert.equal(reads("2027-03-15"), "in 63 days");
      // The zone moves no date.
      assert.match(clockTime("2027-01-30"), /30/u);
    }),
);

clockTest("a moment ahead reads how long until it", () =>
  Effect.gen(function* () {
    const serverClock = yield* ServerClock;
    const now = Date.parse("2027-01-10T12:00:00Z");
    yield* TestClock.setTime(now);
    tick(serverClock);
    const ahead = (/** @type {number} */ ms) =>
      ago(readAtom, new Date(now + ms).toISOString());
    assert.equal(ahead(10 * 1000), "just now");
    assert.equal(ahead(12 * MINUTE), "in 12m");
    assert.equal(ahead(3 * 60 * MINUTE), "in 3h");
    assert.equal(ahead(29 * 24 * 60 * MINUTE), "in 29d");
    assert.equal(ahead(40 * 24 * 60 * MINUTE), "Feb 19");
  }),
);

test("an age's preview says its clock time in the reader's own zone", platform, (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    process.env.TZ = zone;
  });
  process.env.TZ = "America/Los_Angeles";
  // Engines differ on what stands between a date and its time.
  assert.match(
    clockTime("2026-08-15T21:02:00Z"),
    /^Sat, Aug 15, 2026(?:,| at) 2:02 PM PT$/u,
  );
  // The zone as the platform names it where it has no initials.
  process.env.TZ = "Europe/London";
  assert.match(
    clockTime("2026-08-15T08:05:00Z"),
    /^Sat, Aug 15, 2026(?:,| at) 9:05 AM United Kingdom Time$/u,
  );
  assert.equal(clockTime(null), "");
});

clockTest(
  "a message says how long ago within the hour, then its time and day",
  (t) =>
    Effect.gen(function* () {
      const zone = process.env.TZ;
      t.after(() => {
        process.env.TZ = zone;
      });
      process.env.TZ = "America/Los_Angeles";
      const serverClock = yield* ServerClock;
      // Sunday 15 November 2026, 7:20 PM in Los Angeles.
      yield* TestClock.setTime(Date.parse("2026-11-16T03:20:00Z"));
      tick(serverClock);
      const said = (/** @type {string} */ ts) =>
        namesMoment(ts) ? documentRuntime.registry.get(Said.family(ts)) : null;
      assert.deepEqual(said("2026-11-16T03:19:40Z"), {
        day: "",
        time: "just now",
      });
      assert.deepEqual(said("2026-11-16T03:08:00Z"), {
        day: "",
        time: "12m ago",
      });
      assert.deepEqual(said("2026-11-16T02:21:00Z"), {
        day: "",
        time: "59m ago",
      });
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
      assert.deepEqual(said("2026-11-13T23:29:00Z"), {
        day: "Nov 13",
        time: "3:29 PM",
      });
      assert.deepEqual(said("2025-11-15T23:29:00Z"), {
        day: "Nov 15, 2025",
        time: "3:29 PM",
      });
      // A moment the browser's clock puts ahead of the server's is just now.
      assert.deepEqual(said("2026-11-16T03:21:00Z"), { day: "", time: "just now" });
      assert.equal(said(""), null);
    }),
  platform,
);

clockTest("a message's age moves on with the clock's tick", (t) =>
  Effect.gen(function* () {
    const serverClock = yield* ServerClock;
    yield* TestClock.setTime(Date.parse("2026-11-16T03:20:00Z"));
    tick(serverClock);
    const seen = [];
    t.after(
      documentRuntime.registry.subscribe(
        Said.family("2026-11-16T03:19:30Z"),
        ({ time }) => seen.push(time),
        { immediate: true },
      ),
    );
    yield* TestClock.adjust(MINUTE);
    tick(serverClock);
    assert.deepEqual(seen, ["just now", "2m ago"]);
  }),
);

clockTest(
  "Clock updates on server calibration as well as ticks, and isolates calibration errors",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      const base = Date.parse("2026-11-16T00:00:00Z");
      yield* TestClock.setTime(base);
      const seen = [];
      t.after(
        documentRuntime.registry.subscribe(Clock.atom, (now) => seen.push(now), {
          immediate: true,
        }),
      );
      serverClock.observeServerNow("2026-11-16T00:05:00Z", () => {});
      assert.equal(seen.at(-1), base + 5 * MINUTE);
      yield* TestClock.adjust(MINUTE);
      tick(serverClock);
      assert.equal(seen.at(-1), base + 6 * MINUTE);

      // Skew readings that jitter across a rounding boundary wake no atom reader.
      const now = base + MINUTE;
      const skewed = (ms) =>
        serverClock.observeServerNow(
          new Date(now + 5 * MINUTE + ms).toISOString(),
          () => {},
        );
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
      assert.equal(seen.at(-1), now + 5 * MINUTE + 1000);

      // A failing subscriber on calibration is isolated through reportError.
      const reported = [];
      const bad = documentRuntime.registry.subscribe(Clock.atom, () => {
        throw new Error("clock selector broke");
      });
      try {
        serverClock.observeServerNow("2026-11-16T00:10:00Z", (error, context) =>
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
    }),
);

// A message past the hour by a clock the server later corrects says its age again once
// the correction puts it back within the hour.
clockTest(
  "a message's words follow a calibration that puts it back within the hour",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      const base = Date.parse("2026-11-16T12:00:00Z");
      yield* TestClock.setTime(base);
      // Said 50 minutes ago by the server, whose clock runs 15 minutes behind this one.
      const ts = new Date(base - 65 * MINUTE).toISOString();
      serverClock.observeServerNow(new Date(base).toISOString(), () => {});
      tick(serverClock);
      let latest;
      t.after(
        documentRuntime.registry.subscribe(Said.family(ts), (said) => (latest = said), {
          immediate: true,
        }),
      );
      assert.doesNotMatch(latest.time, /ago$/);
      serverClock.observeServerNow(
        new Date(base - 15 * MINUTE).toISOString(),
        () => {},
      );
      assert.deepEqual(latest, { day: "", time: "50m ago" });
    }),
);
