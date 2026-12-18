/* Compiled from commands_ran.ts by build/typescript.mjs; edit that file. */ /* What the page says it ran: the `lf-command-invoked` each command's run ends with
   (dom/keyboard/key-scopes.ts, `sayRan`), recorded from `record` on. Each reading takes
   what it returns, so the next one starts after it. */

const INVOKED = "lf-command-invoked"                                 ;


let recorded                = null;

/** Call `then` each time the page says a command ran, from here on. */
export function onRan(then            )       {
  document.addEventListener(INVOKED, () => then());
}

/** Record each command the page says it ran from here on, forgetting any recorded. */
export function record()       {
  const list         = (recorded = []);
  document.addEventListener(INVOKED, ({ detail }) => list.push(detail));
}

const take = ()         => {
  if (!recorded) throw new Error("nothing records the commands the page runs");
  return recorded.splice(0);
};

/** Each command the page said it ran since the last reading, by its id and the binding
 *  it ran under, or null for none, such as a press. */
export function said()                      {
  return take().map(({ id, binding }) => [id, binding ?? null]);
}

/** The id of each command the page said it ran since the last reading. */
export function ids()           {
  return take().map(({ id }) => id);
}

/** The title each command the page said it ran since the last reading ran under, as
 *  the interaction log names its step. */
export function titles()           {
  return take().map(({ title }) => title);
}
