/* Compiled from widget_trips.ts by build/typescript.mjs; edit that file. */ /* Trips to a widget's places (readings/widget-reveals.ts, `askWidget`), asked as
   `Navigate` asks them. */
import { askWidget } from "/runtime/check-api.js";

/** Ask the widget `id` on the page to draw the place `key` names, and wait for what
 *  the trip comes to: the key of the place it drew, or null where it drew none. */
export async function ask(id        , key        )                         {
  return (await askWidget({ id, scope: { kind: "page" } }, key)) ?? null;
}
