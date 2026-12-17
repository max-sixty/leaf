/* Compiled from ids.ts by build/typescript.mjs; edit that file. */ /* The runtime's identifiers: one random identifier, this document's tab id, and the
   numbering that names an object in a key built of strings.

   `randomId` is 128 random bits as 32 hex digits, for command attempts, draft
   generations, the tab id and document-local names. `crypto.randomUUID()` is
   a secure-context API, absent on a page `leaf --host` serves over plain HTTP to a LAN
   address, where calling it throws. `getRandomValues` is available in every context.
   bootstrap.js, a classic script that cannot import, carries the one copy of it.
   Readers that validate an id hold it to this form, as user_views.py's tab id does. */
export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

// This document's tab id. Its interaction log and its view reports carry the same one, so
// the tab a `user_views` report names is the tab `leaf page interactions --tab` reads.
export const tabId = randomId();

// Returns a function that gives each object it is asked about a whole number, counting
// from 1, and the same number at every later ask, so a key built of strings can name
// the object. It holds the objects weakly.
export function objectIds() {
  const ids                          = new WeakMap();
  let last = 0;
  return (object        ) => {
    let id = ids.get(object);
    if (id === undefined) ids.set(object, (id = ++last));
    return id;
  };
}
