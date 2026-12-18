/* Compiled from shown_window.ts by build/typescript.mjs; edit that file. */ /* The room the window shows the page in (dom/geometry.ts, `shownWindow`): what a float
   the page places stands within, clear of the chrome over the window's edges. */
import { shownWindow } from "/runtime/widget-api.js";

/** The shown window's top and bottom, `gap` inside the chrome. */
export function bounds(gap        )                                  {
  const { top, bottom } = shownWindow({ gap });
  return { top, bottom };
}

/** The shown window's bottom across `element`'s columns, `gap` inside the chrome there. */
export function footAcross(element         , gap        )         {
  const { left, right } = element.getBoundingClientRect();
  return shownWindow({ gap, across: { left, right } }).bottom;
}
