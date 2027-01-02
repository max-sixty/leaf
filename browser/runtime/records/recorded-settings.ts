/* The settings of a form that a widget records, such as a playground's.

   Each quiet act on such a form records every field the user has set, by name, in the map
   its verb declares (`fieldValues`). What one act changed is how its map differs from the
   map of the act before it. Leaf names an act by those settings unless the widget gave it
   words (pending/dispatch.ts), and taking one back goes to them (undo.ts, `placeOf`), so
   no widget that records a form has to say which field a press changed.

   The widget says which controls hold each field and what it starts on (`lfFields`). Of several that share a
   name, as a list of boxes does, the ones whose own value differs are what changed. */
import { Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { labelText } from "../dom/control-labels.js";
import { memberElement } from "../readings/anchor-resolution.js";
import { ownName, quotedName } from "../readings/addressable-names.js";
import { quotedInline, inlineText } from "../lib/inline.js";
import { fieldValues, isQuiet } from "../shared/question.js";
import { registry } from "../state/registry.js";

/** A field an act changed, with its value before and after: undefined where the
 *  user has set none, and the field stands at its start. */
export type Setting = Readonly<{ name: string; was: unknown; now: unknown }>;

type Act = Readonly<{ verb?: string | undefined; detail?: unknown }>;
const mapIn = (detail: unknown, field: string) =>
  ((detail as Record<string, unknown> | null | undefined)?.[field] ?? {}) as Readonly<
    Record<string, unknown>
  >;

/** The settings that `act`, on a widget of `tag`, changed from the detail of the act
 *  `before` it, which only an act on a form reads. Empty for an act that records no form,
 *  and for a sent answer, which changes no setting. */
export function changedSettings(
  tag: string | undefined,
  { verb = "", detail }: Act,
  before: () => unknown,
): readonly Setting[] {
  const declared = registry[tag ?? ""];
  const field = fieldValues(declared?.verbs?.[verb]?.detail);
  if (!declared || !field || !isQuiet(declared, verb)) return [];
  const [was, now] = [mapIn(before(), field), mapIn(detail, field)];
  return Object.keys({ ...now, ...was })
    .map((name) => ({ name, was: was[name], now: now[name] }))
    .filter((setting) => !Equal.equals(setting.was, setting.now));
}

type Field = NonNullable<
  ReturnType<ReturnType<NonNullable<HTMLElement["lfFields"]>>["get"]>
>;
type FormControl = Field["controls"][number];
const picks = (control: FormControl): control is HTMLInputElement =>
  control.type === "radio" || control.type === "checkbox";
// What `value`, a field's, gives the control that is the field's `at`th.
const holds = (control: FormControl, at: number, value: unknown) => {
  const each = [value].flat();
  return picks(control) ? each.includes(control.value) : each[at];
};

const GROUP = "fieldset, [role=group], [role=radiogroup]";
// Where the page shows what a setting changed: the group its radios have to themselves,
// else each control whose own value differs, which for radios is the one picked.
function changedIn({ controls, start }: Field, setting: Setting): Element[] {
  const { was = start, now = start } = setting;
  const [first] = controls;
  if (!first) return [];
  if (controls.length === 1) return [first];
  const moved = controls.filter(
    (control, at) => holds(control, at, was) !== holds(control, at, now),
  );
  if (first.type !== "radio") return moved;
  const group = first.closest(GROUP);
  const alone =
    group &&
    [...group.querySelectorAll<FormControl>("input, select, textarea")].every((each) =>
      controls.includes(each),
    );
  if (alone) return [group];
  return moved.filter((control) => holds(control, 0, now) || moved.length === 1);
}
const changesIn = (widget: Element, settings: readonly Setting[]) => {
  const fields = settings.length ? (widget as HTMLElement).lfFields?.() : undefined;
  return settings
    .flatMap((each) => {
      const field = fields?.get(each.name);
      return field ? changedIn(field, each) : [];
    })
    .filter((each) => !each.matches("[type=hidden]"));
};

/** What an act on `unit` of `widget` changed there: the `settings` it changed, each with
 *  the label around it, else the member or the whole widget. */
export function changedPlaces(
  widget: Element,
  unit: string | undefined,
  settings: readonly Setting[],
): readonly Element[] {
  const places = changesIn(widget, settings).map(
    (each) => each.closest("label") ?? each,
  );
  return places.length ? places : [memberElement(widget, unit)];
}

/** What an act did, by the settings it changed in `widget`, as in "Changed “Tone” and 2
 *  more", or by the widget where the page names none of them. */
export function settingsSaid(
  get: AtomRead,
  widget: Element,
  settings: readonly Setting[],
): string {
  const changes = changesIn(widget, settings);
  const says = (each: Element) =>
    each.getAttribute("aria-label")?.trim() || labelText(each) || ownName(each);
  const name = changes.map(says).find(Boolean);
  if (!name) return `Changed ${inlineText(quotedName(get, widget))}`;
  const more = changes.length > 1 ? ` and ${changes.length - 1} more` : "";
  return `Changed ${quotedInline(name, 48)}${more}`;
}
