/** How far a change to what a page saves moves the page protocol (`layer-registry.md`,
 * "Page protocol").
 *
 * `protocol-baseline.json` holds what a page saves as it last stood (`heldSchemas`), and
 * `build.ts` moves it forward after each build that `protocolRefusal` finds nothing in.
 * A page names what it saves: event kinds and their fields, its widgets' tags, attributes
 * and verbs, the parts and items its comments are on. Its own widgets name what they call
 * (`promised-interface.ts`). So one comparison (`changes`)
 * settles every case: a name or a looser limit that `current` adds is minor, and any
 * other difference is major, since a page already saved may hold what it took away.
 *
 * Operational and cache records (`server/storage/records.ts`) are unversioned single
 * files with tolerant decoding and are not gated here. Nor are what a page sends and the
 * served state: the Leaf serving a page also supplies its runtime.
 */
import { isDeepStrictEqual } from "node:util";
import {
  protocolNumbers,
  protocolOrder,
  protocolRange,
} from "../../server/platform/leases.ts";
import { ANNOTATIONS } from "../../server/source/registry-types.ts";
import type { HeldSchemas, SavedSchemas } from "./contract-types.ts";

type Needs = "minor" | "major";
interface Change {
  readonly at: string;
  readonly what: string;
  readonly needs: Needs;
}

// The objects keyed by a name a page saves, rather than by a schema's keyword. An entry
// of the last two binds the field it is named for.
const BINDS = new Set(["dependentRequired", "dependentSchemas"]);
const NAMED = new Set([
  ...["events", "widgets", "verbs", "contracts", "interface", "properties", "$defs"],
  ...BINDS,
]);
// The lists of names a page saves.
const LISTS = new Set(["enum", "parts"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const looser = (limit: string, prev: unknown, next: unknown): boolean =>
  typeof prev === "number" &&
  typeof next === "number" &&
  (/^(?:max|exclusiveMax)/.test(limit)
    ? next > prev
    : /^(?:min|exclusiveMin)/.test(limit) && next < prev);

/** Each difference from `prev` to `next`, the values under `key` of `within`. */
function* changes(
  prev: unknown,
  next: unknown,
  at: string,
  key = "",
  within: Readonly<Record<string, unknown>> = {},
): Generator<Change> {
  if (isDeepStrictEqual(prev, next)) return;
  if (LISTS.has(key) && Array.isArray(prev) && Array.isArray(next)) {
    for (const name of prev)
      if (!next.includes(name))
        yield { at, what: `${JSON.stringify(name)} is gone`, needs: "major" };
    for (const name of next)
      if (!prev.includes(name))
        yield { at, what: `${JSON.stringify(name)} is new`, needs: "minor" };
  } else if (isObject(prev) && isObject(next) && key !== "const") {
    const named = NAMED.has(key);
    const fields = isObject(within["properties"]) ? within["properties"] : {};
    for (const name of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      if (!named && ANNOTATIONS.has(name)) continue;
      const here = key === "properties" ? `${at}.${name}` : `${at} ${name}`;
      if (!Object.hasOwn(next, name))
        yield { at: here, what: "is gone", needs: "major" };
      else if (!Object.hasOwn(prev, name)) {
        const added = named && !(BINDS.has(key) && Object.hasOwn(fields, name));
        yield { at: here, what: "is new", needs: added ? "minor" : "major" };
      } else if (named) yield* changes(prev[name], next[name], here);
      else
        yield* changes(
          prev[name],
          next[name],
          name === "properties" ? at : here,
          name,
          prev,
        );
    }
  } else if (
    Array.isArray(prev) &&
    Array.isArray(next) &&
    prev.length === next.length
  ) {
    for (const [i, item] of prev.entries())
      yield* changes(item, next[i], `${at}[${i}]`);
  } else
    yield { at, what: "changed", needs: looser(key, prev, next) ? "minor" : "major" };
}

const following = (protocol: string, needs: Needs): string => {
  const [major, minor] = protocolNumbers(protocol);
  return needs === "major" && major > 0 ? `${major + 1}.0` : `${major}.${minor + 1}`;
};

/** What of `saved` the baseline holds: all of it from 1.0, and before then only what
 * every page saves, so that a widget's change moves no number while widgets still
 * change daily. */
export function heldSchemas(saved: SavedSchemas): HeldSchemas {
  const { protocol, events, layer, drafts } = saved;
  return protocolNumbers(protocol)[0] > 0 ? saved : { protocol, events, layer, drafts };
}

/** Why the change from `baseline` to `current` can't keep the protocol `current` has, or
 * null where it can. */
export function protocolRefusal(
  baseline: HeldSchemas,
  current: HeldSchemas,
): string | null {
  const { protocol: was, ...before } = baseline;
  const { protocol: now, ...after } = current;
  if (protocolOrder(now, was) < 0)
    return `Page protocol ${now} is earlier than ${was}, which pages already name. Put $events.protocol in browser/runtime/kernel-registry.json back.`;
  const found = [...changes(before, after, "")];
  const needs = found.some((change) => change.needs === "major") ? "major" : "minor";
  const moved = protocolRange(was) !== protocolRange(now) ? "major" : "minor";
  if (!found.length || (was !== now && (needs === "minor" || moved === "major")))
    return null;
  return [
    `What a page saves changed, which page protocol ${now} doesn't say:`,
    ...found.map((change) => `${change.at.trim()} ${change.what} (${change.needs})`),
  ]
    .concat(
      `Raise $events.protocol in browser/runtime/kernel-registry.json from ${was} to ${following(was, needs)}, or undo an unintended change, then run pnpm run build:browser.`,
      ...(needs === "major" && protocolNumbers(was)[0] > 0
        ? [
            "A higher major version gives up every page saved so far, so it needs the maintainer. Keep the saved names and add to them instead. Where the change is to something only this branch added, first take protocol-baseline.json back from main.",
          ]
        : []),
    )
    .join("\n");
}
