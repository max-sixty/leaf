/**
 * Strict RFC 3339 date-time parser and validator.
 *
 * Requires a real Gregorian calendar date, hours `00`–`23`, minutes and seconds
 * `00`–`59` (no leap second `60`), and an explicit timezone offset (`Z`/`z` or
 * `±HH:MM`).
 */
import { DateTime, Option } from "effect";

const RFC3339_RE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:(Z)|[+-]\d{2}:\d{2})$/i;

/**
 * Parse a strict RFC 3339 timestamp into `DateTime.DateTime`: `DateTime.Utc`
 * for `Z`/`z` and `DateTime.Zoned` preserving the numeric offset for `±HH:MM`.
 */
export const parseRfc3339DateTime = (
  value: string,
): Option.Option<DateTime.DateTime> => {
  const match = RFC3339_RE.exec(value);
  if (match === null) return Option.none();
  const at: Option.Option<DateTime.DateTime> =
    match[2] === undefined ? DateTime.makeZonedFromString(value) : DateTime.make(value);
  // `Date` rolls Feb 31 over to March 3, so the reading must print what was written.
  return Option.filter(at, (moment) =>
    DateTime.formatIsoOffset(moment).startsWith(match[1]!.toUpperCase()),
  );
};

/** Parse a strict RFC 3339 timestamp into `DateTime.Utc` (truncating beyond milliseconds). */
export const parseRfc3339Utc = (value: string): Option.Option<DateTime.Utc> =>
  Option.map(parseRfc3339DateTime(value), DateTime.toUtc);

/** Whether `value` is a strict RFC 3339 date-time carrying an explicit timezone offset. */
export const isRfc3339 = (value: string): boolean =>
  Option.isSome(parseRfc3339DateTime(value));

/** Parse a strict RFC 3339 timestamp into UTC epoch microseconds (truncating beyond 6 digits). */
export const parseRfc3339Micros = (value: string): Option.Option<bigint> =>
  Option.map(parseRfc3339DateTime(value), (at) => {
    const subMillis = /\.\d{3}(\d{1,3})/.exec(value)?.[1] ?? "";
    return BigInt(at.epochMilliseconds) * 1_000n + BigInt(subMillis.padEnd(3, "0"));
  });
