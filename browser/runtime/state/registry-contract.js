/* Compiled from registry-contract.ts by build/typescript.mjs; edit that file. */ /* Registry-declared widget commands as the browser reads them. Composition stamps each
   verb's writer and admitted definition into `$states`
   (`stampDerivedStates` in server/source/registry.ts), so this module derives neither:
   it finds a verb's stamped state and compares a recorded definition with it. */
import { VERB_WRITERS, WIDGET_NAME } from "./kernel-facts.js";

/** One verb's state as composition stamps it (`registry.contract.stamp_states`). */



// The stamped state of the verb an action or report names on `tag`, when the side that
// sent it is the verb's writer.
export function stampedState(
  registry                 ,
  tag        ,
  event                                ,
) {
  const state = registry.$states[tag]?.[event.verb];
  return state?.writer === VERB_WRITERS[event.kind] ? state : null;
}

/** The words the user wrote that an action records: a body record's `value`, or the
 *  `words` a verb takes beside its record (`$verbs`). Read from the definition the
 *  action stands under (`meaning.state`), which admission stamps and a pending action
 *  carries from `$states`, so any package's verb is read the same way. */
export function declaredWords(action


 )                    {
  const state = action.meaning?.state;
  if (!state || typeof state !== "object") return [];
  const { record } = state                                          ;
  if (!record) return [];
  const { value, words } = action.detail;
  return record.kind === "body"
    ? [value          ]
    : ((words                                 ) ?? []);
}

/** The member whose state an action of a verb changes, from the field of its `detail`
 *  that the verb's `unit` names, or undefined where the verb keeps one state for the
 *  whole widget. */
export const unitOf = (
  verb                                               ,
  detail         ,
) =>
  verb?.unit && verb.unit !== "widget"
    ? textOf((detail                                                 )?.[verb.unit])
    : undefined;
const textOf = (value         ) => (typeof value === "string" ? value : undefined);

/** Every member an action of the verb changes, and the widget where it keeps one state:
 *  `unitsOf` in server/source/registry.ts is the server's same reading. */
export const unitsOf = (
  verb                            ,
  { widget, detail }                                                               ,
)                    => {
  const named = verb.unit === "widget" ? widget : detail[verb.unit ?? ""];
  return typeof named === "string" ? [named] : Object.keys(named ?? {});
};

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

// Registry keys share `$names.widget` with the server. Exact custom-element names
// declare widgets; CSS selectors (including lf-options.selected) declare idioms.
export const isElementName = (name        ) => WIDGET_NAME.test(name);
