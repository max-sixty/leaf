/* What tests/journeys/test_thread_response_continuity.py hears inside the page: the
   edit events that reach a reply's field, among them the field's word that it takes an
   edit of its own (annotations/composing/text-field.ts, `#beforeEdit`), which reads as
   "before-edit". */

const BEFORE_EDIT = "lf-before-edit" satisfies keyof DocumentEventMap;

let heard: string[] = [];
const hear = (type: string) => () => {
  heard.push(type === BEFORE_EDIT ? "before-edit" : type);
};

/** Hear, as the document captures them, each `beforeinput`, before-edit and `input`
 *  whose path runs through `box`, forgetting any heard. */
export function hearEditsThrough(box: Element): void {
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
export function hearEditsAt(box: Element): void {
  heard = [];
  for (const type of [BEFORE_EDIT, "input"]) box.addEventListener(type, hear(type));
}

/** The edit events heard since the last reading, in order, taking them. */
export function editsHeard(): string[] {
  return heard.splice(0);
}
