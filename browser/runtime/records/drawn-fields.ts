/* The words the user typed in a plain field a widget draws for itself, where a reload,
 * new data or a revision takes the field away.
 *
 * The widget is never told, since its handlers would record what nobody did. So the words
 * go back only to the field the page declares to be the same one (`nameOf`), if it shows
 * and its widget doesn't hold its value. Any others join the page's comment
 * (records/draft-resume.js, `keepOnPage`). Nothing matches a field by its words, label or
 * place, which name another row's field as readily.
 *
 * Only words the field still holds as the user left them are theirs: a widget may have
 * written over them since (dom/user-inputs.js, `words`). A draft's field is the draft
 * store's (`draftIn`), and a tick or a choice, which is no words, stays the widget's. */
import { BrowserHost } from "/vendor/effect-ui.js";
import { typesText } from "../dom/focus-targets.js";
import { heldSecret, type UserInputsService } from "../dom/user-inputs.js";
import { upFrom } from "../lib/composed-tree.js";
import {
  controlName,
  namedUnder,
  placesIn,
  type ControlName,
} from "../readings/control-name.js";
import { elementById, pageDocument } from "../readings/passages.js";
import { builtIn, closestAcross } from "../shared/shadow-tree.js";
import type { TypedWords } from "./form-preservation.js";

/** What the page declares a field to be: its own id or key (`ControlName`), or its `name`
 *  in the nearest element with an id, in the row (`data-lf-item`) it stands in. */
export type DrawnName = ControlName & { field?: string; row?: string | null };

const rowOf = (node: Element) =>
  closestAcross(node, "[data-lf-item]")?.getAttribute("data-lf-item") ?? null;
/** The field `drawn` names, as the page has it now, or null where none or several are. */
export const drawnField = (drawn: DrawnName | null | undefined): Element | null => {
  const owner = drawn && elementById(drawn.id, pageDocument());
  if (!owner) return null;
  if (drawn.field === undefined) return namedUnder(owner, drawn);
  const named = `[name="${CSS.escape(drawn.field)}"]`;
  const [found, another] = placesIn(owner, named).filter(
    (node) => rowOf(node) === drawn.row,
  );
  return another ? null : (found ?? null);
};
export const nameOf = (node: Element): DrawnName | null => {
  const field = node.getAttribute("name");
  const owner = closestAcross(upFrom(node), "[id]");
  const name =
    controlName(node) ??
    (field && owner
      ? { id: builtIn(owner, "id"), name: owner.localName, field, row: rowOf(node) }
      : null);
  return drawnField(name) === node ? name : null;
};

export const isField = (
  node: Element,
): node is HTMLInputElement | HTMLTextAreaElement =>
  node.matches("input, textarea") && typesText(node);

/** Puts the record's words back in their field and answers whether it holds them. */
export const restoreDrawn = (
  record: TypedWords,
  { changed, words }: UserInputsService,
) => {
  const field = drawnField(record.drawn);
  if (!field || !isField(field) || heldSecret(field)) return false;
  // A widget that shows the words already keeps them itself.
  if (field.value !== record.words) {
    if (!field.checkVisibility()) return false;
    field.value = record.words;
    // Effect UI writes a field's value from the widget's Model again at the next draw,
    // and here, where the Model holds one.
    BrowserHost.htmlHost.select(field, { start: record.words.length });
    if (field.value !== record.words) return false;
  }
  changed.add(field);
  words.set(field, record.words);
  return true;
};
