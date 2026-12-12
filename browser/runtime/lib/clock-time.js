/* Compiled from clock-time.ts by build/typescript.mjs; edit that file. */ /* How Leaf writes when a moment was. */

// The clock time behind an age or a time, with its weekday, date and zone, named as
// briefly as the platform names it: "Sat, Aug 15, 2026, 2:02 PM PT". An age says how
// long ago, and a reader checking a message against a commit, a meeting or a log line
// needs when.
export function clockTime(ts                           ) {
  const at = new Date(ts ?? NaN);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "shortGeneric",
  });
}
