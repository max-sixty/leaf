/* Compiled from thread_response_continuity.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_thread_response_continuity.py hears inside the page: the
   edit events that reach a reply's field, among them the field's word that it takes an
   edit of its own (annotations/composing/text-field.ts, `#beforeEdit`), which reads as
   "before-edit". */



// The field's module defines the field, so this module takes the name's type alone,
// which holds the name spelled here to the field's.
const BEFORE_EDIT                    = "lf-before-edit";

let heard           = [];
const hear = (type        ) => () => {
  heard.push(type === BEFORE_EDIT ? "before-edit" : type);
};

/** Hear, as the document captures them, each `beforeinput`, before-edit and `input`
 *  whose path runs through `box`, forgetting any heard. */
export function hearEditsThrough(box         )       {
  heard = [];
  for (const type of ["beforeinput", BEFORE_EDIT, "input"])
    document.addEventListener(
      type,
      (event) => {
        if (event.composedPath().includes(box)) hear(type)();
      },
      { capture: true },
    );
}

/** Hear each before-edit and `input` that reaches `box` itself, forgetting any heard. */
export function hearEditsAt(box         )       {
  heard = [];
  for (const type of [BEFORE_EDIT, "input"]) box.addEventListener(type, hear(type));
}

/** The edit events heard since the last reading, in order, taking them. */
export function editsHeard()           {
  return heard.splice(0);
}
