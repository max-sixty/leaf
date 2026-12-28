/* Compiled from declared-fact.ts by build/typescript.mjs; edit that file. */ /* A registry fact as it holds for one occurrence of its element, read from the
   occurrence's attributes. The declaration schema (server/source/registry.ts) says which
   facts may take a condition. A reader asking whether the tag declares the fact at all
   reads the declaration instead. */




/** Whether every attribute `when` names holds one of its admitted values. A boolean asks
 * whether a flag is present; other values compare with the attribute's text. */
export const matchesWhen = (attrs            , when                              ) =>
  Object.entries(when ?? {}).every(([attr, values]) =>
    values.some((value) =>
      typeof value === "boolean"
        ? Object.hasOwn(attrs, attr) === value
        : attrs[attr] === value,
    ),
  );

const isConditional = (rule         )                                       =>
  typeof rule === "object" &&
  rule !== null &&
  "when" in rule &&
  Object.keys(rule).length === 1;

/** A fact declared `{when: {attribute: [values]}}` is whether `attrs` match; any other
 * declaration is returned as declared. */
export const holdsFor = (attrs            , rule         )          =>
  isConditional(rule) ? matchesWhen(attrs, rule.when) : rule;
