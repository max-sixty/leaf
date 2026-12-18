/* Compiled from work_items.ts by build/typescript.mjs; edit that file. */ /* The questions on the user as the page's reading holds them
   (records/questions/place.ts, `readWork`), in the terms a test asserts on. */
import { readAtom, readWork } from "/runtime/widget-api.js";



const described = (item      ) => ({
  id: item.id,
  /** The widget that asks it, by its id and tag, or null for any other source. */
  widget:
    item.source.kind === "widget" ? { id: item.source.id, tag: item.source.tag } : null,
  prompt: { text: item.prompt.text, target: item.prompt.target },
  /** Its answer, by the value it holds, or null while it has none. */
  answer: item.answer ? { value: item.answer.value } : null,
  state: item.state,
  answered: item.answered,
});

/** The question `id`, with whether it still waits on its answer, or null while the
 *  page's reading holds none. */
export function question(id        ) {
  const reading = readWork(readAtom);
  const item = reading.byId.get(id);
  return item
    ? { ...described(item), unanswered: reading.unanswered.includes(item) }
    : null;
}

/** Each question a widget on the page asks, in the page's order. */
export function widgetQuestions() {
  return readWork(readAtom)
    .all.filter((item) => item.source.kind === "widget")
    .map(described);
}
