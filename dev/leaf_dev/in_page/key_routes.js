/* Compiled from key_routes.ts by build/typescript.mjs; edit that file. */ /* The commands a key runs from where the user stands (check-api.js, `keyReading`):
   what `leaf-dev words` presses, and the Undo a widget grader waits for. */
import { keyReading, readAtom } from "/runtime/check-api.js";

/** Each command a key runs now, with that key. */
export function routesAtRest()                     {
  return (keyReading(readAtom)?.reading.bindings ?? []).map(({ binding, to }) => [
    to.command,
    binding,
  ]);
}

/** Each command a key runs from where focus stands that travels, as a walk does, and
 *  that `pageRoutes` doesn't hold: the walks of the widget focus is in. */
export function walksHere(pageRoutes                   )                     {
  const read = keyReading(readAtom);
  if (!read) return [];

  const rowOf = (to         ) =>
    read.input.scopes
      .filter(({ scope, of }) => scope === to.scope && of === to.of)
      .flatMap(({ rows }) => rows)
      .find(({ command }) => command === to.command);
  return read.reading.bindings
    .filter(({ to }) => rowOf(to)?.travels && !pageRoutes.includes(to.command))
    .map(({ binding, to }) => [to.command, binding]);
}

/** Whether ⌘Z runs `history.undo` now. */
export function undoOffered()          {
  return (keyReading(readAtom)?.reading.bindings ?? []).some(
    ({ binding, to }) => binding === "Mod+z" && to.command === "history.undo",
  );
}
