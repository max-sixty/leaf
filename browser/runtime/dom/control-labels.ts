import { labelledBy } from "../shared/shadow-tree.js";
import { labelWords } from "../lib/text-format.js";

// The elements labeling a form control: its `<label>`s, and what `aria-labelledby`
// names, as a playground's words beside its range do.
function labelsOf(control: Element): Element[] {
  const { labels } = control as { labels?: NodeListOf<HTMLLabelElement> | null };
  return [...(labels ?? []), ...labelledBy(control)];
}
// The most of a label read for its control's name.
const LABEL = 300;
/** The text of the labels naming a form control, less the control's own where a label
 *  holds it, as a select's options, and less an aside (`<small>`) beside other words: its
 *  name, whether or not the label shows. */
export const labelText = (control: Element) =>
  read(control, "select, datalist, small") || read(control, "select, datalist");
function read(control: Element, leaves: string) {
  const runs = [];
  let room = LABEL;
  for (const label of labelsOf(control)) {
    const walker = document.createTreeWalker(
      label,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) =>
          node instanceof Text
            ? NodeFilter.FILTER_ACCEPT
            : node === control || (node as Element).matches(leaves)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP,
      },
    );
    for (let node = walker.nextNode(); node && room > 0; node = walker.nextNode()) {
      const text = (node as Text).data;
      room -= 1 + text.trim().length;
      runs.push(text);
    }
  }
  return labelWords(runs.join(" "));
}
