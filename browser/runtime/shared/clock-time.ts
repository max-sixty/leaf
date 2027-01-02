/* How Leaf writes when a moment was. */

/** Whether `ts` names a day (`2027-01-30`) rather than a moment. */
export const isCalendarDate = (ts: string | null | undefined): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(ts ?? "");

// The clock time behind an age or a time, with its weekday, date and zone, named as
// briefly as the platform names it: "Sat, Aug 15, 2026, 2:02 PM PT". An age says how
// long ago, and a reader checking a message against a commit, a meeting or a log line
// needs when. A calendar date has no time or zone, so it reads the same everywhere:
// "Sat, Jan 30, 2027".
export function clockTime(ts: string | null | undefined) {
  const at = new Date(ts ?? NaN);
  if (Number.isNaN(at.getTime())) return "";
  const day = {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  } as const;
  if (isCalendarDate(ts))
    return at.toLocaleDateString(undefined, { ...day, timeZone: "UTC" });
  return at.toLocaleString(undefined, {
    ...day,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "shortGeneric",
  });
}
