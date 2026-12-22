/** `event` as the browser sends it for the user's own act (`isTrusted`), which happy-dom
 *  sends none of: the only inputs the runtime counts (dom/user-inputs.js).
 *  @template {Event} E @param {E} event @returns {E} */
export const byUser = (event) =>
  Object.defineProperty(event, "isTrusted", { value: true });
