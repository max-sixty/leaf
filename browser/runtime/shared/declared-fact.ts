/* Registry-declared facts and cross-runtime rules shared by the server and the browser:
   whether a conditional fact holds for an element's attributes (`holdsFor`), whether an
   element is a read-only `<lf-sample>` (`isReadonlySample`), whether an element's body is
   a `<pre>` holding data or Markdown (`DATA_CONTENT`, `bodyIsData`), and why an authored
   allocation override is inert (`authoredInert`). The declaration schema
   (server/source/registry.ts) says which facts may take a condition. A reader asking
   whether the tag declares the fact at all reads the declaration instead. */

type Attributes = Readonly<Record<string, string>>;
type Condition = Readonly<Record<string, readonly (string | boolean)[]>>;

/** Whether an element is a read-only (non-interactive) `<lf-sample>`, whose descendants
 *  take no input and whose host wears `data-lf-readonly`. */
export const isReadonlySample = (tag: string, attrs: Attributes): boolean =>
  tag === "lf-sample" && !Object.hasOwn(attrs, "interactive");

/** Whether every attribute `when` names holds one of its admitted values. A boolean asks
 * whether a flag is present; other values compare with the attribute's text. */
const matchesWhen = (attrs: Attributes, when: Condition | null | undefined) =>
  Object.entries(when ?? {}).every(([attr, values]) =>
    values.some((value) =>
      typeof value === "boolean"
        ? Object.hasOwn(attrs, attr) === value
        : attrs[attr] === value,
    ),
  );

const isConditional = (rule: unknown): rule is { readonly when: Condition } =>
  typeof rule === "object" &&
  rule !== null &&
  "when" in rule &&
  Object.keys(rule).length === 1;

/** A fact declared `{when: {attribute: [values]}}` is whether `attrs` match; any other
 * declaration is returned as declared. */
export const holdsFor = (attrs: Attributes, rule: unknown): unknown =>
  isConditional(rule) ? matchesWhen(attrs, rule.when) : rule;

/** The `content` values whose body is one `<pre>` holding text: in the notation the
 *  element's module reads (`data`), or in Markdown, which Leaf reads (`markdown`). */
export const DATA_CONTENT = ["data", "markdown"] as const;

export const bodyIsData = (
  entry: Readonly<{ content?: string | undefined }> | undefined,
): boolean => DATA_CONTENT.some((kind) => kind === entry?.content);

/** Why an authored allocation override means nothing on its element, or null where it
 *  holds: `"flow"` when a `space` override stands on a flow element, `"content"` when
 *  an override stands outside page content (`<html>`, `<body>`, `<main>`). */
export const authoredInert = (
  key: string,
  declaration: Readonly<{ flow?: unknown }> | undefined,
  attrs: Attributes,
  content: boolean,
): "flow" | "content" | null => {
  if (key === "space" && holdsFor(attrs, declaration?.flow)) return "flow";
  return content ? null : "content";
};

/** HTML class token marking a `<code>` whose text is LaTeX (`page-authoring.md`). */
export const FORMULA_CLASS = "language-math";

/** Whether `className` carries the `language-math` token. */
export const hasFormulaClass = (className: string | null | undefined): boolean =>
  Boolean(className && className.split(/\s+/).includes(FORMULA_CLASS));
