/* Registry-declared widget commands as the browser reads them. Composition stamps each
   verb's admitted definition into `$states`
   (`stampDerivedStates` in server/source/registry.ts), so this module derives none:
   it compares a recorded definition with the stamped one and reads words/units from it. */
import { WIDGET_NAME } from "./kernel-facts.js";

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
    ? (detail as Readonly<Record<string, string>> | undefined)?.[verb.unit]
    : undefined;

/** The verb whose draft holds the words an act of `verb` sends. A widget's verbs that take
 *  `words` share the field its question is answered in, so a revision that has it record
 *  by another of them leaves the user's half-typed words there. */
export const draftVerb = (
  declaration:
    | {
        readonly question?: string;
        readonly verbs?: Readonly<Record<string, { readonly words?: boolean }>>;
      }
    | null
    | undefined,
  verb: string,
) => {
  const { question, verbs } = declaration ?? {};
  return question && verbs?.[verb]?.words && verbs[question]?.words ? question : verb;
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
