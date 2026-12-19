/* Compiled from widget_trips.ts by build/typescript.mjs; edit that file. */ /* Trips to a widget's places (readings/widget-reveals.ts, `askWidget`), asked as
   `Navigate` asks them. */
import { askWidget } from "/runtime/check-api.js";

/** Ask the widget `id` on the page to draw the place `key` names, and wait for what
 *  the trip comes to: the key of the place it drew, or null where it drew none. */
export async function ask(id        , key        )                         {
  return (await askWidget({ id, scope: { kind: "page" } }, key)) ?? null;
}

/** Ask the widget `id` to draw the place `key` names, as `ask` does, and read as the
 *  trip answers, before anything after it runs, which of `lines` (each a line's datum
 *  key) the widget draws as one line each: the key the trip answered, and those of
 *  `lines` it draws. */
export async function askDrawing(
  id        ,
  key        ,
  lines                   ,
)                                                        {
  const answered = (await askWidget({ id, scope: { kind: "page" } }, key)) ?? null;
  const widget = document.getElementById(id);
  if (!widget) throw new Error(`no #${id} on the page`);
  const drawn = lines.filter(
    (line) =>
      widget.querySelectorAll(`[data-line][data-lf-datum="${CSS.escape(line)}"]`)
        .length === 1,
  );
  return { answered, drawn };
}
