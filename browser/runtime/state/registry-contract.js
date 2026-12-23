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
  event                                ,
) {
  const state = registry.$states[tag]?.[event.verb];
  return state?.writer === VERB_WRITERS[event.kind] ? state : null;
}

/** The words the user wrote that an action records, where its verb declares them
 *  (`$verbs`): a body record's `value`, or the detail field a `creates` verb names
 *  (`words`). Read from the definition the action stands under (`meaning.state`),
 *  which admission stamps and a pending action carries from `$states`, so any
 *  package's verb is read the same way. Null for a verb that declares none. */
export function declaredWords(action


 )                {
  const state = action.meaning?.state;
  if (!state || typeof state !== "object") return null;
  const { record, creates } = state


   ;
  const field = record?.kind === "body" ? "value" : creates?.words;
  const words = typeof field === "string" ? action.detail[field] : undefined;
  return typeof words === "string" ? words : null;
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

// Every declared attribute holds one of the admitted values. A boolean asks whether a
// flag is present; other values compare with the attribute's text. The lint holds each
// value to the attribute's schema.
const matchesWhen = (
  readAttr                                 ,
  when                                                                  ,
) =>
  Object.entries(when ?? {}).every(([attr, values]) => {
    const actual = readAttr(attr);
    return values.some((value) =>
      typeof value === "boolean" ? (actual !== null) === value : actual === value,
    );
  });

export const evaluateRule = (
  readAttr                                 ,
  rule         ,
)          =>
  typeof rule === "object" &&
  rule !== null &&
  "when" in rule &&
  Object.keys(rule).length === 1
    ? matchesWhen(readAttr, rule.when                                     )
    : rule;

// A declared fact as it holds for one occurrence over plain authored attributes
// (`readings/declared-marks.js`, `readings/authored-tree.js`).
export const holdsForAttrs = (
  attrs                                  ,
  rule         ,
)          =>
  evaluateRule((name) => (Object.hasOwn(attrs, name) ? attrs[name]  : null), rule);
