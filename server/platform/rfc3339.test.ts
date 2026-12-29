import { assert, describe, it } from "@effect/vitest";
import { DateTime, Equal, Option } from "effect";
import {
  isRfc3339,
  parseRfc3339DateTime,
  parseRfc3339Micros,
  parseRfc3339Utc,
} from "./rfc3339";

describe("platform/rfc3339", () => {
  it("parses equivalent RFC 3339 timestamps consistently across all projections and preserves Z vs offset zones", () => {
    const equivalents = [
      ["2026-10-09T06:08:43Z", "2026-10-09T06:08:43.000Z", false],
      ["2026-10-09t06:08:43z", "2026-10-09T06:08:43.000Z", false],
      ["2026-10-09T06:08:43+00:00", "2026-10-09T06:08:43.000+00:00", true],
      ["2026-10-09T06:08:43-00:00", "2026-10-09T06:08:43.000+00:00", true],
      ["2026-10-08T23:08:43-07:00", "2026-10-08T23:08:43.000-07:00", true],
      ["2026-10-09T11:38:43+05:30", "2026-10-09T11:38:43.000+05:30", true],
    ] as const;

    const expectedUtc = DateTime.makeUnsafe("2026-10-09T06:08:43Z");
    const expectedMs = expectedUtc.epochMilliseconds;
    const expectedUs = BigInt(expectedMs) * 1_000n;

    for (const [input, expectedOffsetIso, isZoned] of equivalents) {
      assert.isTrue(isRfc3339(input), input);
      assert.strictEqual(Option.getOrThrow(parseRfc3339Micros(input)), expectedUs);
      assert.strictEqual(
        Option.getOrThrow(parseRfc3339Utc(input)).epochMilliseconds,
        expectedMs,
      );
      const dt = Option.getOrThrow(parseRfc3339DateTime(input));
      assert.strictEqual(DateTime.isZoned(dt), isZoned, input);
      assert.strictEqual(dt.epochMilliseconds, expectedMs);
      assert.strictEqual(DateTime.formatIsoOffset(dt), expectedOffsetIso);
      if (!isZoned) {
        assert.isTrue(Equal.equals(dt, expectedUtc), input);
      }
    }

    // Boundary offsets ±23:59, leap years, Go zero time, and year 0000.
    for (const valid of [
      "0000-01-01T00:00:00+01:00",
      "0000-02-29T00:00:00Z",
      "0001-01-01T00:00:00+00:00",
      "2000-02-29T00:00:00Z",
      "2024-02-29T23:59:59+23:59",
      "2024-02-29T00:00:00-23:59",
      "9999-12-31T23:59:59-23:59",
    ]) {
      assert.isTrue(isRfc3339(valid), valid);
      assert.isTrue(Option.isSome(parseRfc3339Micros(valid)), valid);
      assert.isTrue(Option.isSome(parseRfc3339Utc(valid)), valid);
      assert.isTrue(Option.isSome(parseRfc3339DateTime(valid)), valid);
    }
    assert.strictEqual(
      DateTime.getPartUtc(
        Option.getOrThrow(parseRfc3339Utc("0001-01-01T00:00:00+00:00")),
        "year",
      ),
      1,
    );
  });

  it("truncates fractional seconds to microseconds for bigint and milliseconds for DateTime, including pre-1970 instants", () => {
    const baseMs = BigInt(
      DateTime.makeUnsafe("2026-10-09T06:08:43Z").epochMilliseconds,
    );
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Micros("2026-10-09T06:08:43.5Z")),
      baseMs * 1_000n + 500_000n,
    );
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Micros("2026-10-09T06:08:43.1234Z")),
      baseMs * 1_000n + 123_400n,
    );
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Micros("2026-10-09T06:08:43.123001Z")),
      baseMs * 1_000n + 123_001n,
    );
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Micros("2026-10-09T06:08:43.123001999Z")),
      baseMs * 1_000n + 123_001n,
    );
    assert.strictEqual(
      DateTime.formatIso(
        Option.getOrThrow(parseRfc3339Utc("2026-10-09T06:08:43.123999Z")),
      ),
      "2026-10-09T06:08:43.123Z",
    );
    assert.strictEqual(
      DateTime.formatIsoOffset(
        Option.getOrThrow(parseRfc3339DateTime("2026-10-09T06:08:43.5-07:00")),
      ),
      "2026-10-09T06:08:43.500-07:00",
    );

    // Pre-1970 fractional seconds move forward from the whole-second instant.
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Micros("1969-12-31T23:59:59.500001Z")),
      -499_999n,
    );
    assert.strictEqual(
      Option.getOrThrow(parseRfc3339Utc("1969-12-31T23:59:59.500999Z"))
        .epochMilliseconds,
      -500,
    );
  });

  it("rejects calendar rollovers, non-leap Feb 29, leap seconds, out-of-range offsets, and non-RFC 3339 syntax across every projection", () => {
    for (const bad of [
      "",
      "2026-02-29T00:00:00Z",
      "2026-02-30T00:00:00Z",
      "2026-02-31T00:00:00Z",
      "2026-04-31T00:00:00Z",
      "1900-02-29T00:00:00Z",
      "2026-00-01T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-01-00T00:00:00Z",
      "2026-01-32T00:00:00Z",
      "2026-10-09T24:00:00Z",
      "2026-10-09T06:60:00Z",
      "2026-10-09T06:08:60Z",
      "2026-10-09T06:08:43+24:00",
      "2026-10-09T06:08:43-24:00",
      "2026-10-09T06:08:43+00:60",
      "2026-10-09T06:08:43+0000",
      "2026-10-09T06:08:43",
      "2026-10-09 06:08:43Z",
      "2026-10-09T06:08:43.Z",
      "2026-10-09T06:08:43+00:00[UTC]",
      " 2026-10-09T06:08:43Z",
      "2026-10-09T06:08:43Z\n",
    ]) {
      assert.isFalse(isRfc3339(bad), bad);
      assert.isTrue(Option.isNone(parseRfc3339Micros(bad)), bad);
      assert.isTrue(Option.isNone(parseRfc3339Utc(bad)), bad);
      assert.isTrue(Option.isNone(parseRfc3339DateTime(bad)), bad);
    }
  });
});
