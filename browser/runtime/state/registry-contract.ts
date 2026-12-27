/* Registry-declared widget commands as the browser reads them. Composition stamps each
   verb's writer and admitted definition into `$states`
   (`stampDerivedStates` in server/source/registry.ts), so this module derives neither:
   it finds a verb's stamped state and compares a recorded definition with it. */
import { VERB_WRITERS, WIDGET_NAME } from "./kernel-facts.js";

/** One verb's state as composition stamps it (`registry.contract.stamp_states`). */
type StampedState = { writer: "user" | "agent"; definition: unknown };
export type StampedRegistry = { $states: Record<string, Record<string, StampedState>> };

// The stamped state of the verb an action or report names on `tag`, when the side that
// sent it is the verb's writer.
export function stampedState(
  registry: StampedRegistry,
  tag: string,
  event: { kind: string; verb: string },
) {
  const state = registry.$states[tag]?.[event.verb];
  return state?.writer === VERB_WRITERS[event.kind] ? state : null;
}

/** The words the user wrote that an action records: a body record's `value`, or the
 *  `words` a verb takes beside its record (`$verbs`). Read from the definition the
 *  action stands under (`meaning.state`), which admission stamps and a pending action
 *  carries from `$states`, so any package's verb is read the same way. */
export function declaredWords(action: {
  detail: Readonly<Record<string, unknown>>;
  meaning?: { state?: unknown } | undefined;
}): readonly string[] {
  const state = action.meaning?.state;
  if (!state || typeof state !== "object") return [];
  const { record } = state as { record?: { kind?: unknown } | null };
  if (!record) return [];
  const { value, words } = action.detail;
  return record.kind === "body"
    ? [value as string]
    : ((words as readonly string[] | undefined) ?? []);
}

/** The member whose state an action of a verb changes, from the field of its `detail`
 *  that the verb's `unit` names, or undefined where the verb keeps one state for the
 *  whole widget. */
export const unitOf = (
  verb: { readonly unit?: string } | null | undefined,
  detail: unknown,
) =>
  verb?.unit && verb.unit !== "widget"
    ? textOf((detail as Readonly<Record<string, unknown>> | undefined)?.[verb.unit])
    : undefined;
const textOf = (value: unknown) => (typeof value === "string" ? value : undefined);

/** Every member an action of the verb changes, and the widget where it keeps one state:
 *  `unitsOf` in server/source/registry.ts is the server's same reading. */
export const unitsOf = (
  verb: { readonly unit?: string },
  { widget, detail }: { widget: string; detail: Readonly<Record<string, unknown>> },
): readonly string[] => {
  const named = verb.unit === "widget" ? widget : detail[verb.unit ?? ""];
  return typeof named === "string" ? [named] : Object.keys(named ?? {});
};

export function sameStateDefinition(recorded: unknown, current: unknown): boolean {
  if (recorded === current) return true;
  if (
    !recorded ||
    !current ||
    typeof recorded !== "object" ||
    typeof current !== "object" ||
    Array.isArray(recorded) !== Array.isArray(current)
  )
    return false;
  const fields = new Map(Object.entries(recorded));
  const other = new Map(Object.entries(current));
  return (
    fields.size === other.size &&
    [...fields].every(
      ([key, value]) => other.has(key) && sameStateDefinition(value, other.get(key)),
    )
  );
}

// Registry keys share `$names.widget` with the server. Exact custom-element names
// declare widgets; CSS selectors (including lf-options.selected) declare idioms.
export const isElementName = (name: string) => WIDGET_NAME.test(name);
