/* Compiled from secret-field.ts by build/typescript.mjs; edit that file. */ /* Which fields hold a secret, whose words Leaf neither carries nor records. */

const SECRET = /^(cc-number|cc-csc|one-time-code)$/i;

/** Whether a field of this `type` and `autocomplete` holds a secret. */
export const holdsSecret = (type = "", autocomplete = "") =>
  type.toLowerCase() === "password" ||
  autocomplete.split(/\s+/).some((token) => SECRET.test(token));
