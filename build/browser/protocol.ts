/** Which schema changes move the page protocol (`layer-registry.md`, "Page protocol").
 *
 * `protocol-baseline.json` holds each schema as it last stood (`baselineSchemas`), and
 * `build.ts` moves it forward after each build `protocolBreaks` finds nothing in. At
 * the same protocol, every event record, `$events.ownership`, `layer.json`, and
 * `drafts.json` stay as they were, apart from annotations, and the event kinds stay the
 * same, since a Leaf skips a kind it doesn't know. Operational and cache records
 * (`server/storage/records.ts`) are unversioned single files with tolerant decoding and
 * are not gated here.
 *
 * Equality, rather than a field-by-field comparison of what each side accepts, costs a
 * protocol bump for an added optional field on a logged event; Leaf spends no code on
 * compatibility with earlier runtimes, so that cost is the one taken. The number stays a
 * hand-moved integer rather than a digest of these schemas, since Leaf orders protocols:
 * it refuses a newer Leaf's page and renews an older one.
 *
 * What a page sends, the `verbs` its layer declares and the served state are
 * not among them: the Leaf serving a page also supplies its runtime and composes its
 * layer (`server/serving/runtime.ts`), so no older reader or sender meets them.
 */
import { isDeepStrictEqual } from "node:util";
import {
  ANNOTATIONS,
  type EventsSection,
  type JsonSchemaObject,
} from "./contract-types.ts";

export interface BaselineSchemas {
  readonly protocol: number;
  readonly events: EventsSection;
  readonly layer: JsonSchemaObject;
  readonly drafts: JsonSchemaObject;
}

// A schema without its annotations. A map keeps every name, since a field may be named
// like an annotation, and a value under `const` or `enum` is data.
const MAPS = new Set("properties dependentSchemas dependentRequired $defs".split(" "));
function bare(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null) return schema;
  if (Array.isArray(schema)) return schema.map(bare);
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !ANNOTATIONS.has(key))
      .map(([key, value]) => [
        key,
        key === "const" || key === "enum"
          ? value
          : MAPS.has(key) && typeof value === "object" && value !== null
            ? Object.fromEntries(
                Object.entries(value).map(([name, field]) => [name, bare(field)]),
              )
            : bare(value),
      ]),
  );
}
const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(bare(a), bare(b));

export const baselineSchemas = ({
  protocol,
  events,
  layer,
  drafts,
}: BaselineSchemas): BaselineSchemas => ({
  protocol,
  events,
  layer,
  drafts,
});

/** Each change from `baseline` to `current` that needs the page protocol to move, as
 * lines naming what changed; none where nothing does. `baseline` and `current` are
 * `baselineSchemas` readings. */
export function protocolBreaks(
  baseline: BaselineSchemas,
  current: BaselineSchemas,
): string[] {
  if (baseline.protocol !== current.protocol) return [];
  const refused: string[] = [];
  const [kinds, now] = [baseline.events.kinds, current.events.kinds];
  for (const kind of new Set([...Object.keys(kinds), ...Object.keys(now)])) {
    const prev = kinds[kind];
    const next = now[kind];
    if (!next) refused.push(`event ${kind}: the kind is gone`);
    else if (!prev) refused.push(`event ${kind}: the kind is new`);
    else if (!same(prev.record, next.record))
      refused.push(`event ${kind}: the record changed`);
  }
  if (!isDeepStrictEqual(baseline.events.ownership, current.events.ownership))
    refused.push("$events.ownership: changed");
  if (!same(baseline.layer, current.layer))
    refused.push("layer.json: the schema changed");
  if (!same(baseline.drafts, current.drafts))
    refused.push("drafts.json: the schema changed");
  return refused;
}
