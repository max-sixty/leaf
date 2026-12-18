/* Compiled from widgets_playgrounds.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_playgrounds.py reads inside the page. */
import { readWidget } from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { named, readAtom, says } from "/runtime/widget-api.js";

/** Whether `target`'s name holds `words` as the page reads it from the author's markup
 *  (`named`), and whether what it says holds them (`says`). */
export function holdsWords(
  target         ,
  words        ,
)                                         {
  return {
    authored: inlineText(named(readAtom, target)).includes(words),
    spoken: says(readAtom, target).includes(words),
  };
}

/** The value `field` holds in the settings the page reads `playground` as tuned to, or
 *  null before any tune. */
export function tunedValue(playground         , field        )          {
  const tune = readWidget(playground).state["tune"];
  const values          = tune?.detail?.["values"];
  return values && typeof values === "object" ? Reflect.get(values, field) : null;
}
