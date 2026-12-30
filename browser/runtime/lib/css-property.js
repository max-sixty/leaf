/* Compiled from css-property.ts by build/typescript.mjs; edit that file. */ /* CSS custom-property declaration validation shared by the runtime and packages. */

const CUSTOM_PROPERTY = /^--(?:[\w-]|[^\0-\x7f])+$/;

/** Whether `name` and `value` stand as one non-empty CSS custom-property declaration, so
 *  a semicolon, closing brace, or unclosed bracket, comment, or string can neither end a
 *  declaration early nor swallow declarations after it. Rejects `""` explicitly because
 *  Firefox and WebKit report `CSS.supports("--x", "") === true`, where an empty custom
 *  property would suppress `var(--x, fallback)` instead of leaving it unset. */
export const declaresCustomProperty = (name        , value        )          =>
  CUSTOM_PROPERTY.test(name) &&
  value !== "" &&
  CSS.supports(name, value) &&
  !CSS.supports(name, `${value};`);
