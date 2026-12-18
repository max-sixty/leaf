/* The questions on the user as the page's reading holds them
   (records/questions/place.ts, `readWork`), in the terms a test asserts on. */
import { readAtom, readWork } from "/runtime/widget-api.js";

type Reading = ReturnType<typeof readWork>;
type Item = Reading["all"][number];

const described = (reading: Reading, item: Item) => ({
  id: item.id,
  /** The widget that asks it, by its id and tag, or null for any other source. */
  widget:
    item.source.kind === "widget" ? { id: item.source.id, tag: item.source.tag } : null,
  prompt: { text: item.prompt.text, target: item.prompt.target },
  /** The value its answer holds, or null while it holds none. */
  value: item.answer?.value ?? null,
  state: item.state,
  answered: item.answered,
  /** Whether it still waits on its answer. */
  unanswered: reading.unanswered.some((one) => one.id === item.id),
});

/** The question `id`, or null while the page's reading holds none. */
export function question(id: string) {
  const reading = readWork(readAtom);
  const item = reading.all.find((one) => one.id === id);
  return item ? described(reading, item) : null;
}

/** Each question a widget on the page asks, in the page's order. */
export function widgetQuestions() {
  const reading = readWork(readAtom);
  return reading.all
    .filter((item) => item.source.kind === "widget")
    .map((item) => described(reading, item));
}
