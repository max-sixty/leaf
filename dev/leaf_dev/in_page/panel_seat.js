/* Compiled from panel_seat.ts by build/typescript.mjs; edit that file. */ /* The floating panel's one seat for words that pass, such as a notice or a walk's
   position (panel/field-controller.ts, `passing`), which the suite and `leaf-dev words`
   read. */

/** The words in the seat: the Leaf icon's peek while it shows one over an open view,
 *  else an error standing over the field's words (records/comment-field.js), else the
 *  empty field's placeholder, after the name of a walk's pips, which stand in for the
 *  walk's position in words (records/walk-position.js, `walkStops`). */
export function panelSays()         {
  const peek = document.querySelector(".lf-fp-peek");
  if (peek?.hasAttribute("data-lf-shown")) return peek.textContent.trim();
  const cover = document.querySelector(".lf-fp-field .lf-compose-error:not([hidden])");
  if (cover) return cover.textContent.trim();
  const pips = document
    .querySelector(".lf-fp-field .lf-stops")
    ?.getAttribute("aria-label");
  const words =
    document.querySelector(".lf-fp-field leaf-text")?.getAttribute("placeholder") ?? "";
  return pips ? `${pips} ${words}`.trim() : words;
}

/** Whether the seat's words hold `words`, or with `holds` false, whether they don't. */
export function says(words        , holds         )          {
  return panelSays().includes(words) === holds;
}
