/* The settings of a form that a widget records, such as a playground's.

   Each quiet act on such a form records every field the user has set, by name, in the map
   its verb declares (`fieldValues`). What one act changed is how its map differs from the
   map of the act before it. Leaf names an act by those settings unless the widget gave it
   words (pending/dispatch.ts), and taking one back goes to them (undo.ts, `placeOf`), so
   no widget that records a form has to say which field a press changed.

   A setting stands on the page as the controls of its `name`, in the widget or in a form
   of the widget's. */
import { Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { ownName, quotedName } from "../readings/addressable-names.js";
import { named } from "../readings/passages.js";
import { quotedInline, inlineText } from "../lib/inline.js";
import { fieldValues, isQuiet } from "../shared/question.js";
import { registry } from "../state/registry.js";

type Act = Readonly<{ verb?: string | undefined; detail?: unknown }>;
const mapIn = (detail: unknown, field: string) =>
  ((detail as Record<string, unknown> | null | undefined)?.[field] ?? {}) as Readonly<
    Record<string, unknown>
  >;

/** The names of the settings that `act`, on a widget of `tag`, changed from the detail of
 *  the act `before` it, which only an act on a form reads. Empty for an act that records no form, and for a sent
 *  answer, which changes no setting. */
export function changedSettings(
  tag: string | undefined,
  { verb = "", detail }: Act,
  before: () => unknown,
): readonly string[] {
  const declared = registry[tag ?? ""];
  const field = fieldValues(declared?.verbs?.[verb]?.detail);
  if (!declared || !field || !isQuiet(declared, verb)) return [];
  const [was, now] = [mapIn(before(), field), mapIn(detail, field)];
  return Object.keys({ ...now, ...was }).filter(
    (name) => !Equal.equals(was[name], now[name]),
  );
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const GROUP = "fieldset, [role=group], [role=radiogroup]";
const controlsOf = (widget: Element, name: string) =>
  [
    ...document.querySelectorAll<Control>(
      `:is(input, select, textarea)[name="${CSS.escape(name)}"]`,
    ),
  ].filter(
    (each) =>
      each.type !== "hidden" && (widget.contains(each) || widget.contains(each.form)),
  );

// What a label calls its control: its words less those of the control, as a list's
// options, and of an aside on it.
const wordsOn = (get: AtomRead, label: Element) =>
  inlineText(named(get, label, (each) => each.matches("select, textarea, small")));

/** Where the page draws the setting `name` of `widget`, and what it calls it, or null
 *  where it draws none. Radios or boxes that share a name are the group that holds them
 *  and no other setting; without one, the setting is the control that is on. */
export function settingOn(
  get: AtomRead,
  widget: Element,
  name: string,
): { at: Element; says: string } | null {
  const controls = controlsOf(widget, name);
  const [first] = controls;
  if (!first) return null;
  const group = controls.length > 1 ? first.closest(GROUP) : null;
  const alone =
    group !== null &&
    [...group.querySelectorAll<Control>("input, select, textarea")].every(
      (each) => each.name === name,
    );
  if (alone) return { at: group, says: ownName(group) };
  const control = controls.find((each) => "checked" in each && each.checked) ?? first;
  const label = control.labels?.[0];
  return {
    at: label?.contains(control) ? label : control,
    says: control.ariaLabel || (label ? wordsOn(get, label) : ""),
  };
}

/** What an act did, by the settings it changed in `widget`, as in "Changed “Tone” and 2
 *  more", or by the widget where the page names none of them. */
export function settingsSaid(
  get: AtomRead,
  widget: Element,
  names: readonly string[],
): string {
  const [first, ...more] = names.flatMap(
    (name) => settingOn(get, widget, name)?.says || [],
  );
  const said = first ? quotedInline(first, 48) : inlineText(quotedName(get, widget));
  return `Changed ${said}${more.length ? ` and ${more.length} more` : ""}`;
}
