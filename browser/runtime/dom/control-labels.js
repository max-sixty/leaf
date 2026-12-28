/* Compiled from control-labels.ts by build/typescript.mjs; edit that file. */ import { keepFieldKeys } from "../base/field-keys.js";
import { coarsePointer } from "../base/pointer.js";
import { composingKey } from "../lib/keys.js";
import { labelledBy } from "../lib/shadow-tree.js";
import { labelWords } from "../lib/words.js";

/** Keep keys typed into a native search field with Leaf (base/field-keys.js), leaving a
 *  key the field's own view prevented with that view. On a phone, a Return that neither
 *  answers puts the keyboard away, which can cover all the search found: the browser
 *  reports the words as changed at that Return, or as the field loses focus. */
export function asSearchField                       (field   )    {
  field.enterKeyHint = "search";
  keepFieldKeys(field, { prevented: "stays" });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && composingKey(event)) event.preventDefault();
  });
  field.addEventListener("change", () => {
    if (coarsePointer.matches) field.blur();
  });
  return field;
}

// The elements labelling a form control: its `<label>`s, and what `aria-labelledby`
// names, as a playground's words beside its range do.
function labelsOf(control         )            {
  const { labels } = control                                                    ;
  return [...(labels ?? []), ...labelledBy(control)];
}
// The most of a label read for its control's name.
const LABEL = 300;
/** The text of the labels naming a form control, less the control's own where a label
 *  holds it, as a select's options: its name, whether or not the label shows. */
export function labelText(control         ) {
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
            : node === control || (node           ).matches("select, datalist")
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP,
      },
    );
    for (let node = walker.nextNode(); node && room > 0; node = walker.nextNode()) {
      const text = (node        ).data;
      room -= 1 + text.trim().length;
      runs.push(text);
    }
  }
  return labelWords(runs.join(" "));
}
