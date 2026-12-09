/* Compiled from registry-contract.ts by build/typescript.mjs; edit that file. */ /* Registry-declared widget commands as the browser reads them. Composition stamps each
   verb's writer and admitted definition into `$states` (Python's
   `registry.contract.stamp_states`), so this module derives neither: it finds a verb's
   stamped state and compares a recorded definition with it. */
import { VERB_WRITERS, WIDGET_NAME } from "./kernel-facts.js";

/** One verb's state as composition stamps it (`registry.contract.stamp_states`). */



// The stamped state of the verb an action or report names on `tag`, when the side that
// sent it is the verb's writer.
export function stampedState(
  registry                 ,
  tag        ,
  event                                  ,
) {
  const state = registry.$states[tag]?.[event.action];
  return state?.writer === VERB_WRITERS[event.kind] ? state : null;
}

/** The words the user wrote that an action records, where its verb declares them
 *  (`$verbs`): a body record's `value`, the whole text its unit reads as (`whole`), or
 *  the detail field a `creates` verb names (`words`), the words of one child. Read
 *  from the definition the action stands under (`meaning.state`), which admission
 *  stamps and a pending action carries from `$states`, so any package's verb is read
 *  the same way. Null for a verb that declares none. */
export function declaredWords(action


 )                                          {
  const state = action.meaning?.state;
  if (!state || typeof state !== "object") return null;
  const { record, creates } = state


   ;
  const whole = record?.kind === "body";
  const field = whole ? "value" : creates?.words;
  const text = typeof field === "string" ? action.detail[field] : undefined;
  return typeof text === "string" ? { text, whole } : null;
}

export function sameStateDefinition(recorded         , current         )          {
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

// Registry keys share `$names.widget` with Python. Exact custom-element names
// declare widgets; CSS selectors (including lf-options.selected) declare idioms.
export const isElementName = (name        ) => WIDGET_NAME.test(name);
