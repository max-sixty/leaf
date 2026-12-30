/* Compiled from declared-fact.ts by build/typescript.mjs; edit that file. */ /* Registry-declared facts and cross-runtime rules shared by the server and the browser:
   whether a conditional fact holds for an element's attributes (`holdsFor`), whether an
   element's body is a `<pre>` holding data or Markdown (`DATA_CONTENT`, `bodyIsData`),
   and why an authored allocation override is inert (`authoredInert`). The declaration
   schema (server/source/registry.ts) says which facts may take a condition. A reader
   asking whether the tag declares the fact at all reads the declaration instead. */




/** Whether every attribute `when` names holds one of its admitted values. A boolean asks
 * whether a flag is present; other values compare with the attribute's text. */
const matchesWhen = (attrs            , when                              ) =>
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

/** The `content` values whose body is one `<pre>` holding text: in the notation the
 *  element's module reads (`data`), or in Markdown, which Leaf reads (`markdown`). */
export const DATA_CONTENT = ["data", "markdown"]         ;

export const bodyIsData = (
  entry                                                        ,
)          => DATA_CONTENT.some((kind) => kind === entry?.content);

/** Why an authored allocation override means nothing on its element, or null where it
 *  holds: `"flow"` when a `space` override stands on a flow element, `"content"` when
 *  an override stands outside page content (`<html>`, `<body>`, `<main>`). */
export const authoredInert = (
  key        ,
  declaration                                          ,
  attrs            ,
  content         ,
)                            => {
  if (key === "space" && holdsFor(attrs, declaration?.flow)) return "flow";
  return content ? null : "content";
};
