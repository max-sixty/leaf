/* lf-playground: a page's own `<form>`, whose values drive a preview and can be sent.
 *
 * The author writes an ordinary form and puts `<lf-playground>` round it and whatever
 * should follow its values. The form keeps its meaning on the web:
 * - The form with a submit button is the one sent: its values are recorded, asked for on
 *   On Me and undone from the same button. The server reads the same fact off the markup
 *   (`awaits.submits`, `../registry.json`).
 * - A form with no submit button, or with `method="dialog"`, sends nothing. Its values
 *   still reach the preview, so an explorer is a playground whose forms all lack one.
 * - The browser decides when a form submits (Enter, constraint validation,
 *   `formnovalidate`, `form=`), which button did it, what a disabled field leaves out
 *   and what `type="reset"` restores. This module hears the `submit` and `reset` events.
 *
 * `<lf-playground>` draws no box (`display: contents`), and the author's nodes are drawn
 * where they wrote them, so the page keeps its layout. `controls` opts into Leaf's
 * (`../defaults.css`). Leaf says where the choice stands on what the author wrote:
 * - A submit button sends the form, and pressed again with nothing changed it does nothing.
 *   Undo takes a choice back, as it does any gesture. The button keeps its words, which On
 *   Me, the undo notice and the record call an answer by, and one with a `name` reads
 *   pressed while its value is the choice in force.
 * - A reset button reads Undo changes while there are changes to what was sent, and Undo
 *   reset straight after it cleared the form. Otherwise it resets.
 * - `<lf-playground-output>` says above its words whether the agent has them, and strikes
 *   the value sent beside each one that has changed since. Where the page shows no such
 *   words, a line after the form's buttons says it, beside Undo.
 *
 * - Fields, buttons and presets are read from Source, so the first draw is right.
 * - Each value stands on `<lf-playground>` (`data-lf-playground-field-*` and
 *   `--lf-playground-field-*`) and reaches live samples through `SampleHostShare`. Where
 *   Leaf sets a control itself (a preset, a reload, Undo, another tab), it sends the
 *   control's `input` and `change`, so a page script listening to its form follows.
 * - What the log doesn't hold lives in `Kept` (`kept: ["unsent"]`), shared across mounted
 *   copies and surviving a reload: edits until the log's `tune` holds them, and the
 *   settings of a form that isn't sent. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnRow,
  drawRoot,
  drawSource,
  Kept,
  RecordAction,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  sourceText,
  TakeBack,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  agentName,
  focusDestination,
  onCurrentLocation,
  onPress,
  says,
} from "/runtime/widget-api.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import { actionPress } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";

type Json = Schema.Json;
type Configuration = Readonly<Record<string, Json>>;

const NAME = /^[\w-]+$/;
const PAUSE_MS = 1000;
const ONE_PRESS = [
  ".lf-playground-preset",
  'button[type="reset"]',
  'label:has(> input:is([type="checkbox"], [type="radio"]))',
  'input:is([type="checkbox"], [type="radio"], [type="range"])',
].join(", ");
const UNHELD = new Set(["button", "submit", "reset", "image", "file"]);
const TYPED = new Set(["text", "search", "url", "email", "tel", "password"]);
// What a press on a reset button does instead of the author's words for it.
const UNDO_CHANGES = "Undo changes";
const UNDO_RESET = "Undo reset";
// On each button that sends the form: whether the choice it sent stands.
const STANDING = "data-lf-playground-submit";
// On a reset button that would undo rather than reset.
const BACK = "data-lf-playground-back";

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const configurationJSON = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : item,
  ) ?? "undefined";

// A value as an `<output for>` shows it.
const shown = (value: Json | undefined) =>
  typeof value === "boolean" ? (value ? "on" : "off") : words(value, ", ");

/** Whether two configurations, or two of their values, are the same: a list holds the
 * same items in the same order, and an object the same entries in any order. */
export const same = (left: unknown, right: unknown) =>
  configurationJSON(left) === configurationJSON(right);

const words = (value: Json | undefined, between = " ") =>
  value === null || value === undefined
    ? ""
    : Array.isArray(value)
      ? value.join(between)
      : String(value);

// Whether a field's value stands as one declaration of `property` in the playground's
// style attribute, so that a semicolon, quote or bracket in an authored value neither
// ends it early nor runs on into the declarations after it, the author's own among them:
// CSS takes it as the property's value, and a semicolon after it ends it, where an open
// quote or bracket would take the semicolon in.
const declares = (property: string, value: string) =>
  CSS.supports(property, value) && !CSS.supports(property, `${value};`);

// ---------- fields ----------

const FieldKind = Schema.Literals([
  "radios",
  "checkbox",
  "number",
  "checkboxes",
  "multiple",
  "select",
  "text",
]);

const Field = Schema.Struct({
  name: Schema.String,
  kind: FieldKind,
  quoted: Schema.Boolean,
  /** Whether it belongs to the form the submit button sends. */
  sent: Schema.Boolean,
  options: Schema.Array(Schema.String),
  input: Schema.NullOr(Schema.Record(Schema.String, Schema.String)),
  initial: Schema.Json,
});
type Field = typeof Field.Type;
type FieldControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attributes = Readonly<Record<string, string>>;

const inputsOf = (controls: readonly FieldControl[]) =>
  controls.filter((each): each is HTMLInputElement => each instanceof HTMLInputElement);
const optionsOf = (controls: readonly FieldControl[]) => {
  const [select] = controls;
  return select instanceof HTMLSelectElement ? [...select.options] : [];
};
const number = (input: HTMLInputElement) =>
  Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;

function probe(attributes: Attributes, value: string) {
  const copy = document.createElement("input");
  for (const [name, item] of Object.entries(attributes)) copy.setAttribute(name, item);
  copy.value = value;
  return copy;
}

// What to write in place of an authored value a field can't hold: its options, or the
// number its min, max and step turn that one into. A slider given words takes its middle
// value, which says nothing of them, so only a number is answered with one.
function holdsInstead({ options, input }: Field, value: Json) {
  if (options.length) return `; it holds ${options.join(", ")}`;
  if (!input || typeof value !== "number" || !Number.isFinite(value)) return "";
  const held = number(probe(input, String(value)));
  return held === null || held === value
    ? ""
    : `; its min, max and step make that ${held}`;
}

const selection = (
  options: HTMLOptionElement[],
  picked: (option: HTMLOptionElement) => boolean,
) => Object.freeze(options.filter(picked).map((option) => option.value));

function read(field: Field, controls: readonly FieldControl[]): Json {
  switch (field.kind) {
    case "radios":
      return inputsOf(controls).find((radio) => radio.checked)?.value ?? null;
    case "checkbox":
      return inputsOf(controls)[0]?.checked ?? false;
    case "number": {
      const [input] = inputsOf(controls);
      return input ? number(input) : null;
    }
    case "checkboxes":
      return Object.freeze(
        inputsOf(controls)
          .filter((box) => box.checked)
          .map((box) => box.value),
      );
    case "multiple":
      return selection(optionsOf(controls), (option) => option.selected);
    default:
      return controls[0]?.value ?? "";
  }
}

function holds(field: Field, value: unknown) {
  const listed = () => field.options.some((option) => option === value);
  switch (field.kind) {
    case "radios":
      return value === null || listed();
    case "checkbox":
      return typeof value === "boolean";
    // A number box shows a number out of its range, as on the way to a longer one, and the
    // browser judges it when the form is sent. A slider can't show one.
    case "number":
      return (
        value === null ||
        (typeof value === "number" &&
          !!field.input &&
          number(probe(field.input, String(value))) === value)
      );
    case "checkboxes":
    case "multiple":
      return (
        Array.isArray(value) &&
        value.every((item) => typeof item === "string" && field.options.includes(item))
      );
    case "select":
      return typeof value === "string" && listed();
    default:
      return (
        typeof value === "string" &&
        (!field.input || probe(field.input, value).value === value)
      );
  }
}

function write(field: Field, controls: readonly FieldControl[], value: Json) {
  switch (field.kind) {
    case "radios":
      for (const radio of inputsOf(controls)) radio.checked = radio.value === value;
      return;
    case "checkbox":
      for (const box of inputsOf(controls)) box.checked = value === true;
      return;
    case "checkboxes":
      for (const box of inputsOf(controls))
        box.checked = Array.isArray(value) && value.includes(box.value);
      return;
    case "multiple": {
      const picked = Array.isArray(value) ? value : [];
      for (const option of optionsOf(controls)) {
        const selected = picked.includes(option.value);
        if (option.selected !== selected) option.selected = selected;
      }
      return;
    }
    default:
      if (controls[0]) controls[0].value = words(value);
  }
}

const turns = ({ kind }: Field, control: FieldControl, from: Json, to: Json) =>
  kind === "radios"
    ? control.value === (to ?? from)
    : kind !== "checkboxes" ||
      !Array.isArray(from) ||
      !Array.isArray(to) ||
      from.includes(control.value) !== to.includes(control.value);

function parseSetting(field: Field, raw: string): Json {
  switch (field.kind) {
    case "checkbox":
      if (raw !== "true" && raw !== "false")
        throw new Error(`checkbox ${field.name} takes true or false, not ${raw}`);
      return raw === "true";
    case "number":
      return Number(raw.trim() || NaN);
    case "checkboxes":
    case "multiple":
      return Object.freeze(
        [...new Set(raw.split(/\s+/).filter(Boolean))].sort(
          (left, right) => field.options.indexOf(left) - field.options.indexOf(right),
        ),
      );
    default:
      return field.input?.type?.toLowerCase() === "color" ? raw.toLowerCase() : raw;
  }
}

const collectSelectOptions = (
  children: readonly SourceNode[],
): { value: string; selected: boolean }[] => {
  const out: { value: string; selected: boolean }[] = [];
  const visit = (nodes: readonly SourceNode[]) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (child.tag === "option") {
        const value = Object.hasOwn(child.attrs, "value")
          ? (child.attrs.value ?? "")
          : sourceText(child).trim();
        out.push({ value, selected: Object.hasOwn(child.attrs, "selected") });
      } else if (child.tag === "optgroup") {
        visit(child.children);
      }
    }
  };
  visit(children);
  return out;
};

function fieldFromSource(
  name: string,
  controls: readonly SourceElement[],
  sent: boolean,
): Field {
  const [control, ...others] = controls;
  if (!control) throw new Error(`field ${name} has no control`);
  const inputType = (el: SourceElement) => (el.attrs.type ?? "text").toLowerCase();
  const radios = controls.filter(
    (each) => each.tag === "input" && inputType(each) === "radio",
  );
  const base = {
    name,
    quoted: false,
    sent,
    options: [] as string[],
    input: null,
  };
  if (radios.length === controls.length) {
    const values = radios.map((radio) => radio.attrs.value ?? "on");
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value))
        throw new Error(`field ${name} repeats radio value ${value}`);
      seen.add(value);
    }
    const lastChecked = radios.findLast((radio) =>
      Object.hasOwn(radio.attrs, "checked"),
    );
    return {
      ...base,
      kind: "radios",
      options: values,
      initial: lastChecked ? (lastChecked.attrs.value ?? "on") : null,
    };
  }
  const checked = (each: SourceElement) => Object.hasOwn(each.attrs, "checked");
  if (
    others.length &&
    controls.every((each) => each.tag === "input" && inputType(each) === "checkbox")
  )
    return {
      ...base,
      kind: "checkboxes",
      options: controls.map((box) => box.attrs.value ?? "on"),
      initial: Object.freeze(
        controls.filter(checked).map((box) => box.attrs.value ?? "on"),
      ),
    };
  if (others.length)
    throw new Error(
      `field ${name} names more than one control that isn't a radio or checkbox`,
    );
  if (control.tag === "input" && inputType(control) === "checkbox")
    return {
      ...base,
      kind: "checkbox",
      initial: checked(control),
    };
  if (
    control.tag === "input" &&
    (inputType(control) === "range" || inputType(control) === "number")
  ) {
    return {
      ...base,
      kind: "number",
      input: control.attrs,
      initial: number(probe(control.attrs, control.attrs.value ?? "")),
    };
  }
  if (control.tag === "select") {
    const options = collectSelectOptions(control.children);
    const values = options.map((option) => option.value);
    if (Object.hasOwn(control.attrs, "multiple")) {
      return {
        ...base,
        kind: "multiple",
        options: values,
        initial: Object.freeze(options.filter((o) => o.selected).map((o) => o.value)),
      };
    }
    return {
      ...base,
      kind: "select",
      options: values,
      initial:
        (options.findLast((option) => option.selected) ?? options[0])?.value ?? "",
    };
  }
  const input = control.tag === "input" ? control.attrs : null;
  const rawInitial =
    control.tag === "textarea" ? sourceText(control) : (control.attrs.value ?? "");
  return {
    ...base,
    kind: "text",
    quoted: !input || TYPED.has(inputType(control)),
    input,
    initial: input ? probe(input, rawInitial).value : rawInitial,
  };
}

// ---------- reading the forms from Source ----------

type ParsedPreset = Readonly<{
  label: string;
  settings: Readonly<Record<string, Json>>;
}>;

type ParsedForms = Readonly<{
  fields: readonly Field[];
  /** The submit buttons of the form that is sent, in order: the first is its default. */
  submits: readonly SourceElement[];
  /** The form's child holding the last of its buttons, or that button outside the form. */
  finish: SourceElement | undefined;
  /** Each reset button, with the names of the fields its form holds. */
  resets: ReadonlyMap<SourceElement, readonly string[]>;
  presets: ReadonlyMap<SourceElement, ParsedPreset>;
  output: SourceElement | undefined;
  /** The tag of each field the form that is sent leaves out, for want of a name. */
  nameless: readonly string[];
  /** Whether every field of the form that is sent starts empty and may stay so. */
  startsEmpty: boolean;
}>;

const NO_CHILDREN: readonly SourceNode[] = [];

const attrOf = (node: SourceElement, name: string) =>
  (node.attrs[name] ?? "").toLowerCase();

// What this playground doesn't read: a playground inside it, inert markup and a quotation.
const isOutside = (node: SourceElement): boolean =>
  node.tag === "lf-playground" ||
  node.tag === "template" ||
  Boolean(node.opaque) ||
  Object.hasOwn(node.marks ?? {}, "data-lf-exhibit") ||
  Object.hasOwn(node.attrs, "data-lf-exhibit");

const holdsValue = (node: SourceElement): boolean =>
  node.tag === "select" ||
  node.tag === "textarea" ||
  (node.tag === "input" && !UNHELD.has(attrOf(node, "type")));
const isField = (node: SourceElement): boolean =>
  Boolean(node.attrs.name) && holdsValue(node);

// A button that sends its form, as HTML decides it and as `structure.py` reads it for the
// server (`_sends`): one whose `method="dialog"` only closes a dialog sends nothing.
const sends = (node: SourceElement, form: SourceElement): boolean =>
  (node.tag === "button"
    ? attrOf(node, "type") === "submit" ||
      (!["button", "reset"].includes(attrOf(node, "type")) &&
        !Object.hasOwn(node.attrs, "commandfor") &&
        !Object.hasOwn(node.attrs, "command"))
    : node.tag === "input" && attrOf(node, "type") === "submit") &&
  (node.attrs.formmethod ?? form.attrs.method ?? "").toLowerCase() !== "dialog";

const required = (node: SourceElement, name: string): string => {
  if (!Object.hasOwn(node.attrs, name)) throw new Error(`${node.tag} needs ${name}`);
  return node.attrs[name]!;
};

function parsePreset(node: SourceElement, fields: readonly Field[]): ParsedPreset {
  const label = required(node, "label");
  const settings = node.children.filter(
    (child): child is SourceElement =>
      typeof child !== "string" && child.tag === "lf-playground-setting",
  );
  if (!settings.length) throw new Error(`preset ${label} is empty`);
  return {
    label,
    settings: Object.fromEntries(
      settings.map((setting) => {
        const name = required(setting, "for");
        const raw = required(setting, "value");
        const target = fields.find((field) => field.name === name);
        if (!target) throw new Error(`preset ${label} names no field ${name}`);
        const value = parseSetting(target, raw);
        if (
          value === null ||
          !holds(target, value) ||
          (target.kind === "number" &&
            !probe(target.input ?? {}, String(value)).validity.valid)
        )
          throw new Error(
            `preset ${label} sets ${name} to ${raw}, which it can't hold${holdsInstead(target, value)}`,
          );
        return [name, value];
      }),
    ),
  };
}

// Read once for each revision's markup, which every edit and draw asks for.
const parsed = new WeakMap<readonly SourceNode[], ParsedForms>();
function parseForms({ children = NO_CHILDREN }: Props): ParsedForms {
  const held = parsed.get(children) ?? readForms(children);
  parsed.set(children, held);
  return held;
}

function readForms(children: readonly SourceNode[]): ParsedForms {
  type Found = {
    node: SourceElement;
    within: SourceElement | null;
    top: SourceElement;
  };
  const found: Found[] = [];
  const visit = (
    nodes: readonly SourceNode[],
    within: SourceElement | null,
    top?: SourceElement,
  ) => {
    for (const node of nodes) {
      if (typeof node === "string" || isOutside(node)) continue;
      const child = within ? (top ?? node) : node;
      found.push({ node, within, top: child });
      visit(
        node.children,
        within ?? (node.tag === "form" ? node : null),
        within ? child : undefined,
      );
    }
  };
  visit(children, null);
  const tagged = (tag: string) =>
    found.flatMap(({ node }) => (node.tag === tag ? [node] : []));
  const forms = tagged("form");
  if (!forms.length) throw new Error("playground needs a <form> holding its fields");
  const [output, ...others] = tagged("lf-playground-output");
  if (others.length)
    throw new Error("playground takes at most one lf-playground-output");

  // Each control's form: the one its `form` names, or else the one around it.
  const owned = found.flatMap(({ node, within, top }) => {
    const form = Object.hasOwn(node.attrs, "form")
      ? forms.find((each) => each.attrs.id === node.attrs.form)
      : within;
    return form ? [{ node, form, top }] : [];
  });
  const submitting = owned.filter(({ node, form }) => sends(node, form));
  const sent = submitting[0]?.form ?? null;
  if (submitting.some(({ form }) => form !== sent))
    throw new Error(
      "playground sends one form, and two have a submit button; give each its own lf-playground",
    );

  const controls = new Map<string, SourceElement[]>();
  const names = new Set(
    owned.flatMap(({ node, form }) =>
      form === sent && isField(node) ? [node.attrs.name!] : [],
    ),
  );
  const readable = (name: string) => {
    if (!NAME.test(name))
      throw new Error(
        `field name ${name} needs letters, digits, hyphens and underscores alone`,
      );
  };
  for (const { node } of submitting) {
    const { name } = node.attrs;
    if (!name) continue;
    readable(name);
    if (names.has(name))
      throw new Error(`${name} names both a field and a submit button`);
  }
  for (const { node, form } of owned) {
    const name = node.attrs.name!;
    if (form === sent && name && attrOf(node, "type") === "file")
      throw new Error(`field ${name} is a file, which a choice can't hold`);
    if (!isField(node) || (form !== sent && names.has(name))) continue;
    readable(name);
    controls.set(name, [...(controls.get(name) ?? []), node]);
  }
  const fields = [...controls].map(([name, each]) =>
    fieldFromSource(name, each, names.has(name)),
  );

  // An `<output for>` names a field, or a field by its id as it does on the web.
  const ids = new Set(
    found.flatMap(({ node }) => (isField(node) ? [node.attrs.id] : [])),
  );
  const within = (node: SourceNode): SourceNode[] =>
    typeof node === "string" ? [] : [node, ...node.children.flatMap(within)];
  const inSentence = new Set(output && within(output));
  for (const node of tagged("output")) {
    const name = node.attrs.for?.trim();
    if (name && !/\s/.test(name) && !controls.has(name) && !ids.has(name))
      throw new Error(`<output for="${name}"> names no field`);
    // What the agent was told would change with no choice to send again.
    if (sent && name && controls.has(name) && !names.has(name) && inSentence.has(node))
      throw new Error(
        `<output for="${name}"> in lf-playground-output names a field the form doesn't send`,
      );
  }

  return {
    fields,
    submits: submitting.map(({ node }) => node),
    finish: owned.findLast(
      ({ node, form }) =>
        form === sent && (sends(node, form) || attrOf(node, "type") === "reset"),
    )?.top,
    resets: new Map(
      owned.flatMap(({ node, form }) =>
        ["button", "input"].includes(node.tag) && attrOf(node, "type") === "reset"
          ? [
              [
                node,
                owned.flatMap((each) =>
                  each.form === form && isField(each.node)
                    ? [each.node.attrs.name!]
                    : [],
                ),
              ] as const,
            ]
          : [],
      ),
    ),
    presets: new Map(
      tagged("lf-playground-preset").map((node) => [node, parsePreset(node, fields)]),
    ),
    output,
    nameless: owned.flatMap(({ node, form }) =>
      form === sent && holdsValue(node) && !node.attrs.name
        ? [
            `<${node.tag}${["id", "type"]
              .filter((name) => node.attrs[name])
              .map((name) => ` ${name}="${node.attrs[name]}"`)
              .join("")}>`,
          ]
        : [],
    ),
    startsEmpty:
      fields.every(
        (field) =>
          !field.sent || !words(field.initial === false ? null : field.initial),
      ) &&
      !owned.some(
        ({ node, form }) =>
          form === sent && holdsValue(node) && Object.hasOwn(node.attrs, "required"),
      ),
  };
}

// ---------- reading Leaf's state ----------

function verbOf(state: WidgetState | undefined, verb: "tune" | "choose") {
  const reading = state?.[verb];
  return reading && "action" in reading ? reading : null;
}

// The choice in force, or null where the newest one holds no values, as one withdrawn does.
function recordedChoice(state: WidgetState | undefined) {
  const choice = verbOf(state, "choose");
  if (!choice?.action || !isRecord(choice.detail.values)) return null;
  const { values, says } = choice.detail;
  return {
    values: values as Configuration,
    says: isRecord(says) ? String(Object.values(says)[0]) : null,
  };
}

function tuneValues(state: WidgetState | undefined) {
  const tune = verbOf(state, "tune");
  return tune?.action && isRecord(tune.detail.values) ? tune.detail.values : null;
}

// ---------- messages & model ----------

const Props = Schema.Struct({
  ...widgetProps,
});
type Props = typeof Props.Type;

const Configuration = Schema.Record(Schema.String, Schema.Json);

export const PlaygroundMessage = UiSchema.TaggedEnum({
  Edited: { name: Schema.String, value: Schema.Json },
  Ended: {},
  ReadTune: {},
  TuneAdmitted: { values: Configuration },
  PressedPreset: { settings: Configuration },
  AimedPreset: { settings: Schema.NullOr(Configuration) },
  // The form's own events. `left` names the disabled fields a submission leaves out, and
  // `button` is which of the form's submit buttons sent it, reading `says`.
  Submitted: {
    left: Schema.Array(Schema.String),
    button: Schema.Number,
    says: Schema.String,
  },
  WasReset: { names: Schema.Array(Schema.String) },
  // A press on a reset button while it undoes, with its form's fields.
  WentBack: { names: Schema.Array(Schema.String) },
  // The keys for a submit button and Reset, and an answer given from On Me, which act on
  // the form itself.
  PressedSubmit: { button: Schema.Number },
  PressedUndo: {},
  PressedReset: {},
  CollectedSampleFocus: { reports: Schema.Array(SampleFocusReport) },
  ReadPage: {
    left: Schema.Array(Schema.String),
    instruction: Schema.String,
    showsOutput: Schema.Boolean,
    labels: Schema.Array(Schema.String),
  },
  MeasuredControls: { height: Schema.Number },
  RestoreSampleFocus: {},
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const SampleHostScope = Html.component({
  name: "SampleHost",
  props: SampleHostState,
  model: Schema.Null,
  message: Message,
  events: Message,
  shares: {
    key: SampleHostShare,
    schema: SampleHostState,
    value: ({ props }) => props,
    collects: {
      schema: SampleFocusReport,
      onChange: (reports) => Message.CollectedSampleFocus({ reports }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

const Model = Schema.Struct({
  values: Configuration,
  defaults: Configuration,
  // Locally edited fields retained until the server admits them: `true` means unsent
  // (waiting to commit), `false` means sent (in flight or kept after a refusal).
  retained: Schema.Record(Schema.String, Schema.Boolean),
  keptKey: Schema.String,
  // What the page last showed (`ReadPage`), and the disabled fields its form leaves out.
  left: Schema.Array(Schema.String),
  instruction: Schema.String,
  showsOutput: Schema.Boolean,
  labels: Schema.Array(Schema.String),
  controlsHeight: Schema.NullOr(Schema.Number),
  focusedSample: Schema.Boolean,
  restoreSampleFocus: Schema.Number,
  // The preset the pointer rests on or the keyboard reached, whose picks the form marks.
  aimed: Schema.NullOr(Configuration),
  // What the last reset cleared, until the user sets something or sends.
  cleared: Schema.NullOr(Configuration),
});
type Model = typeof Model.Type;

export const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Ended()),
);

const PlaygroundRoot = Renderer.ref<HTMLElement>("Playground.root");

/** Press one of the form's own submit buttons, or with none reset it, so that the browser
 *  validates it and the page's scripts hear the event a press would send. */
export const ActOnForm = Command.make(
  "PlaygroundActOnForm",
  { args: { button: Schema.NullOr(Schema.Number) } },
  ({ button }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(PlaygroundRoot));
      const submit = host && submitsOf(host)[button ?? 0];
      if (button === null) submit?.form?.reset();
      else submit?.form?.requestSubmit(submit);
      return Component.noop;
    }),
);

const FocusStanding = Command.make("PlaygroundFocusStanding", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const host = Option.getOrNull(yield* refs.lookup(PlaygroundRoot));
    const button = host && submitsOf(host).find((each) => each.getAttribute(STANDING));
    if (button) focusDestination(button, "return");
    return Component.noop;
  }),
);

const keptUnsent = (kept: Props["kept"]): Configuration =>
  isRecord(kept?.unsent) ? (kept.unsent as Configuration) : {};

const hasUnsent = (model: Pick<Model, "retained">) =>
  Object.values(model.retained).some(Boolean);

const picked = (values: Configuration, names: readonly string[]): Configuration =>
  Object.fromEntries(
    names.flatMap((name) =>
      Object.hasOwn(values, name) ? [[name, values[name]!]] : [],
    ),
  );

const sentNames = (props: Props) =>
  parseForms(props)
    .fields.filter(({ sent }) => sent)
    .map(({ name }) => name);

// What the log doesn't hold: the edits waiting to be recorded, and what the user set in a
// form that isn't sent.
const unrecorded = (props: Props, model: Model) =>
  picked(
    model.values,
    parseForms(props).fields.flatMap(({ name, sent }) =>
      (
        sent
          ? Object.hasOwn(model.retained, name)
          : !same(model.values[name], model.defaults[name])
      )
        ? [name]
        : [],
    ),
  );

const keepUnsent = (props: Props, model: Model) => {
  if (props.exhibit || !props.id) return [];
  const entries = unrecorded(props, model);
  if (same(entries, keptUnsent(props.kept))) return [];
  const next = Object.keys(entries).length ? entries : undefined;
  return [Kept.set({ id: props.id, name: "unsent", scope: props.scope }, next)];
};

// What the undo notice calls the choice.
const named = ({ attrs }: Props) => (attrs?.label ? `“${attrs.label}”` : "your choice");

/** The model with these fields set by the user, those the form sends waiting to be
 *  recorded. */
const edited = (props: Props, model: Model, set: Configuration): Model => ({
  ...model,
  cleared: null,
  values: { ...model.values, ...set },
  retained: {
    ...model.retained,
    ...Object.fromEntries(
      sentNames(props).flatMap((name) =>
        Object.hasOwn(set, name) ? [[name, true]] : [],
      ),
    ),
  },
});

const fieldDefaults = (fields: readonly Field[]): Configuration =>
  Object.fromEntries(fields.map(({ name, initial }) => [name, initial]));

function restore(model: Model, fields: readonly Field[], props: Props) {
  const defaults = fieldDefaults(fields);
  const sent = fields.filter((field) => field.sent).map(({ name }) => name);
  const recorded = tuneValues(props.state) ?? picked(defaults, sent);
  const kept = keptUnsent(props.kept);
  const keptKey = configurationJSON(kept);
  // Adopt what another copy or a remount left in Kept when it differs from local edits.
  const local = unrecorded(props, model);
  const adopted = keptKey !== model.keptKey && !same(local, kept);
  const candidate: Record<string, unknown> = { ...recorded };
  const retained: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(adopted ? kept : local)) {
    if (!sent.includes(name)) {
      candidate[name] = value;
      continue;
    }
    // Only TuneAdmitted clears sent edits, even when an optimistic tune matches them.
    const needsSend = adopted || model.retained[name] === true;
    if (needsSend && same(recorded[name], value)) continue;
    candidate[name] = value;
    retained[name] = needsSend;
  }
  // Each field's value, or its default where that holds none the field can.
  const values = Object.fromEntries(
    fields.map((field) => {
      const value = candidate[field.name];
      return [field.name, holds(field, value) ? (value as Json) : field.initial];
    }),
  );
  return { next: { ...model, defaults, values, retained, keptKey }, adopted };
}

function commit(props: Props, model: Model) {
  const stop = Command.interrupt(Pause);
  if (!props.state?.tune?.available)
    return {
      retained: model.retained,
      commands: [stop, ...keepUnsent(props, model)],
    };
  const names = sentNames(props);
  const values = picked(model.values, names);
  const recorded = tuneValues(props.state) ?? picked(model.defaults, names);
  if (same(values, recorded)) {
    // Drop only unsent entries that now match recorded state; keep any already-sent
    // (`false`) entries until server admission confirms them.
    const retained = Object.fromEntries(
      Object.entries(model.retained).filter(([, needsSend]) => !needsSend),
    );
    return {
      retained,
      commands: [stop, ...keepUnsent(props, { ...model, retained })],
    };
  }
  // Keep every changed or retained field in `retained` as sent (`false`) and leave Kept
  // intact until `TuneAdmitted` confirms the server admitted the tune.
  const retained: Record<string, boolean> = Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(model.retained),
        ...names.filter((name) => !same(values[name], recorded[name])),
      ]),
    ].map((name) => [name, false] as const),
  );
  return {
    retained,
    commands: [
      stop,
      ...keepUnsent(props, { ...model, retained }),
      RecordAction.make({
        verb: "tune",
        detail: { values },
        says: "Changed the playground's settings",
      }).pipe(
        Command.map((delivery) =>
          delivery === "admitted" ? Message.TuneAdmitted({ values }) : Component.noop,
        ),
      ),
    ],
  };
}

// What a choice says of every field the form sends now: one a revision added since holds
// its default there.
const sentOf = (model: Model, fields: readonly Field[], values: Configuration) => ({
  ...picked(
    model.defaults,
    fields.flatMap(({ name, sent }) => (sent ? [name] : [])),
  ),
  ...values,
});

// The recorded choice, whether the settings still match it, and the button that sent it.
function standingChoice(props: Props, model: Model, forms: ParsedForms) {
  const { fields, submits } = forms;
  const recorded = recordedChoice(props.state);
  if (!recorded) return null;
  const { values, says } = recorded;
  const against = sentOf(model, fields, values);
  return {
    values,
    says,
    against,
    chosen: fields.every(
      ({ name, sent }) =>
        !sent ||
        (!Object.hasOwn(values, name) && model.left.includes(name)) ||
        same(against[name], model.values[name]),
    ),
    button:
      submits.find(
        ({ attrs }) => attrs.name && values[attrs.name] === (attrs.value ?? ""),
      ) ?? submits.find(({ attrs }) => !attrs.name),
  };
}

/** What a reset button of a form holding `names` undoes instead of resetting: the reset
 *  just made, or the changes made since the choice was sent. */
function wayBack(props: Props, model: Model, names: readonly string[]) {
  const { cleared, values, defaults } = model;
  if (
    cleared &&
    same(Object.keys(cleared).sort(), [...new Set(names)].sort()) &&
    same(picked(values, names), picked(defaults, names))
  )
    return { says: UNDO_RESET, to: cleared };
  const { fields } = parseForms(props);
  const recorded = recordedChoice(props.state);
  if (!recorded) return null;
  const sent = sentOf(model, fields, recorded.values);
  const held = fields.filter(
    (field) =>
      field.sent && names.includes(field.name) && holds(field, sent[field.name]),
  );
  return held.some(({ name }) => !same(sent[name], values[name]))
    ? {
        says: UNDO_CHANGES,
        to: picked(
          sent,
          held.map(({ name }) => name),
        ),
      }
    : null;
}

// ---------- DOM helpers for Mounts ----------

const belongsTo = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

type Listed = FieldControl | HTMLButtonElement;
const isListed = (node: Element): node is Listed =>
  node.matches("button, input, select, textarea");

const formsOf = (host: HTMLElement) =>
  [...host.querySelectorAll("form")].filter((form) => belongsTo(host, form));

/** The form's own controls, wherever they stand in the playground. */
const listedIn = (host: HTMLElement, form: HTMLFormElement) =>
  [...form.elements].filter(
    (node): node is Listed => isListed(node) && belongsTo(host, node),
  );

/** The buttons that send the form, in the order Source has them, as the view marks them. */
const submitsOf = (host: HTMLElement) =>
  [
    ...host.querySelectorAll<HTMLButtonElement | HTMLInputElement>(`[${STANDING}]`),
  ].filter((button) => belongsTo(host, button));

const labelOn = (button: HTMLButtonElement | HTMLInputElement) => {
  const { visibility } = getComputedStyle(button);
  const shown = (node: Node): string => {
    if (node instanceof Text) return node.data;
    if (!(node instanceof Element) || node.getAttribute("aria-hidden") === "true")
      return "";
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility !== visibility) return "";
    const said = [...node.childNodes].map(shown).join("");
    return node.localName !== "br" && /^(inline|contents)/.test(style.display)
      ? said
      : ` ${said} `;
  };
  const own =
    button.getAttribute("aria-label") ?? [...button.childNodes].map(shown).join("");
  return own.replace(/\s+/g, " ").trim() || button.value || "Submit";
};

/** The names of the fields a form's reset clears. */
const namesIn = (host: HTMLElement, form: HTMLFormElement | null) =>
  [...fieldControls(host)].flatMap(([name, [control]]) =>
    control?.form === form ? [name] : [],
  );

/** The button Enter presses. */
const submitOf = (host: HTMLElement) => submitsOf(host)[0];

function fieldControls(host: HTMLElement) {
  const sent = submitOf(host)?.form;
  const found = new Map<string, FieldControl[]>();
  const forms = formsOf(host).sort((a, b) => Number(b === sent) - Number(a === sent));
  // Forms that aren't sent share a name's field, as Source reads them.
  for (const form of forms)
    for (const control of listedIn(host, form)) {
      if (control instanceof HTMLButtonElement || UNHELD.has(control.type)) continue;
      const held = found.get(control.name) ?? [];
      if (!control.name || (form !== sent && held[0]?.form === sent && sent)) continue;
      found.set(control.name, [...held, control]);
    }
  return found;
}

const leftOut = (host: HTMLElement) =>
  [...fieldControls(host)].flatMap(([name, controls]) =>
    controls.every((control) => control.matches(":disabled")) ? [name] : [],
  );

function fieldOfControl(host: HTMLElement, fields: readonly Field[], node: Element) {
  const name = node.getAttribute("name");
  const field = name === null ? undefined : fields.find((each) => each.name === name);
  if (!field) return null;
  const controls = fieldControls(host).get(field.name) ?? [];
  return controls.some((control) => control === node) ? { field, controls } : null;
}

// Whether `node` stands in one of the playground's forms, in a control that joins one from
// elsewhere or in a preset, rather than in what they drive.
function inControls(host: HTMLElement, node: Element) {
  const at = node.closest("label, button, input, select, textarea");
  const control = at instanceof HTMLLabelElement ? at.control : at;
  const form =
    node.closest("form") ?? (control && isListed(control) ? control.form : null);
  return !!node.closest("lf-playground-preset") || (!!form && belongsTo(host, form));
}

const inPreview = (host: HTMLElement, node: Element) =>
  node.parentElement?.closest("lf-playground") === host && !inControls(host, node);

const slotsOf = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLOutputElement>("output[for]")]
    .filter((node) => belongsTo(host, node))
    .map((node) => {
      const named = (node.getAttribute("for") ?? "").trim();
      const target = host.querySelector(`#${CSS.escape(named)}`);
      return { node, name: target?.getAttribute("name") ?? named };
    });

const outputElementOf = (host: HTMLElement): HTMLElement | null =>
  [...host.querySelectorAll<HTMLElement>("lf-playground-output")].find((el) =>
    belongsTo(host, el),
  ) ?? null;

// A long sentence scrolls in Leaf's layout: brings the words a setting just changed to the
// top of its view, a line clear of its edge, and moves nothing else.
function showIn(sentence: Element, slot: Element) {
  const [line, view] = [slot.getBoundingClientRect(), sentence.getBoundingClientRect()];
  const above = line.top - 2 * line.height - view.top;
  if (above >= 0 && line.bottom <= view.bottom) return;
  const { scrollTop, scrollHeight, clientHeight } = sentence;
  const top = Math.max(0, Math.min(scrollTop + above, scrollHeight - clientHeight));
  if (Math.abs(top - scrollTop) >= 1) sentence.scrollTo({ top, behavior: "instant" });
}

function previewLocation(host: HTMLElement, focusedSample: boolean) {
  let at: Element | null = document.activeElement;
  if (!at || !inPreview(host, at)) return null;
  while (at instanceof HTMLIFrameElement) {
    const sample = at.closest("lf-sample");
    if (sample) return focusedSample ? at : null;
    at = at.contentDocument?.activeElement ?? null;
  }
  return at && at !== at.ownerDocument.body ? at : null;
}

// What `Show` shows and hears by: the model's working configuration, and the sample
// whose focus a press in the controls keeps.
const ShowArgs = Schema.Struct({
  interactive: Schema.Boolean,
  fields: Schema.Array(Field),
  // What the fields are drawn from, so a revision that draws one anew writes its value.
  children: SourceNodes,
  values: Configuration,
  aimed: Schema.NullOr(Configuration),
  // The values last sent, which each one changed since is shown beside.
  sent: Schema.NullOr(Configuration),
  focusedSample: Schema.Boolean,
  // Fields the form leaves out, which the author hears of.
  nameless: Schema.Array(Schema.String),
});
type ShowArgs = typeof ShowArgs.Type;

// What the page's scripts have heard each field hold, from the reader's own events or from
// Leaf's (`now`, the control it is sending them on), so they hear every value Leaf sets
// once. What a script sets in answer is the reader's, as any script's is.
type Telling = { now: FieldControl | null; readonly told: Map<string, Json> };

// The user's edits and presses anywhere in the playground, its controls and preview.
const hearing = (
  host: HTMLElement,
  args: ShowArgs,
  changes: Stream.Stream<ShowArgs>,
  telling: Telling,
) => {
  let { fields, focusedSample } = args;
  return Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      const send = (message: Msg) => Queue.offerUnsafe(queue, message);
      const ownForm = (event: Event) =>
        event.target instanceof window.HTMLFormElement && belongsTo(host, event.target)
          ? event.target
          : null;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;
          host.addEventListener(
            "input",
            (event) => {
              const { target } = event;
              if (target === telling.now || !(target instanceof Element)) return;
              const found = fieldOfControl(host, fields, target);
              if (!found) return;
              const { name } = found.field;
              const value = read(found.field, found.controls);
              telling.told.set(name, value);
              send(Message.Edited({ name, value }));
            },
            { capture: true, signal },
          );
          for (const type of ["change", "click"])
            host.addEventListener(
              type,
              (event) => {
                if (event.target !== telling.now && event.target !== host)
                  send(Message.Ended());
              },
              { signal },
            );
          // The browser presses the first submit button for Enter in a field, with no
          // click count and focus still in the field. An answer that stands is sent instead.
          host.addEventListener(
            "click",
            (event) => {
              const { target } = event;
              if (!(target instanceof Element)) return;
              const back = target.closest<HTMLButtonElement>(`[${BACK}]`);
              if (back && belongsTo(host, back)) {
                event.preventDefault();
                send(Message.WentBack({ names: namesIn(host, back.form) }));
                return;
              }
              const at = document.activeElement;
              const standing = submitsOf(host).find((each) =>
                each.getAttribute(STANDING),
              );
              if (
                !standing ||
                target !== submitOf(host) ||
                !event.isTrusted ||
                event.detail !== 0 ||
                at === target ||
                !(at instanceof HTMLInputElement) ||
                !inControls(host, at)
              )
                return;
              event.preventDefault();
              standing.form?.requestSubmit(standing);
            },
            { signal },
          );
          host.addEventListener(
            "submit",
            (event) => {
              const form = ownForm(event);
              if (!form) return;
              const { submitter } = event;
              const submits = submitsOf(host);
              const button = submits.findIndex((each) =>
                submitter ? each === submitter : each.form === form && !each.name,
              );
              const pressed = submits[button];
              // A dialog's form closes it; any other would leave the page.
              if (pressed || form.method !== "dialog") event.preventDefault();
              if (!pressed) return;
              send(
                Message.Submitted({
                  left: leftOut(host),
                  button,
                  says: labelOn(pressed),
                }),
              );
            },
            { signal },
          );
          host.addEventListener(
            "reset",
            (event) => {
              const form = ownForm(event);
              if (!form || event.defaultPrevented) return;
              const names = namesIn(host, form);
              // The browser clears the form's controls once this event is over, those a
              // page script draws from a field among them.
              setTimeout(() => send(Message.WasReset({ names })));
            },
            { signal },
          );
          host.addEventListener(
            "mousedown",
            (event) => {
              const { target } = event;
              if (!(target instanceof Element)) return;
              const pressed = target.closest(ONE_PRESS);
              if (
                pressed?.closest("lf-playground") !== host ||
                !inControls(host, pressed) ||
                !previewLocation(host, focusedSample)
              )
                return;
              const selection = getSelection();
              const focusNode = selection?.focusNode;
              const focusEl =
                focusNode instanceof Element
                  ? focusNode
                  : (focusNode?.parentElement ?? null);
              if (selection && (!focusEl || !inPreview(host, focusEl)))
                selection.removeAllRanges();
              if (!target.closest('input[type="range"]')) event.preventDefault();
            },
            { signal },
          );
          const stopPress = onPress((start) =>
            holdRangePreview(
              start,
              signal,
              host,
              () => focusedSample,
              () => send(Message.RestoreSampleFocus()),
            ),
          );
          return () => {
            controller.abort();
            stopPress();
          };
        }),
        (release) => Effect.sync(release),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          ({ fields, focusedSample } = next);
        }),
      );
    }),
  );
};

function holdRangePreview(
  start: PointerEvent,
  connected: AbortSignal,
  host: HTMLElement,
  focusedSample: () => boolean,
  requestSampleRestore: () => void,
) {
  if (start.button !== 0) return;
  const target = start.composedPath()[0];
  if (!(target instanceof Element)) return;
  const range = target.closest('input[type="range"]');
  if (!range || range.closest("lf-playground") !== host || !inControls(host, range))
    return;
  const currentLocation = previewLocation(host, focusedSample());
  if (!currentLocation) return;
  const hold = new AbortController();
  const signal = AbortSignal.any([connected, hold.signal]);
  const close = () => hold.abort();
  const restoreFocus = (at: EventTarget | null) => {
    if (signal.aborted) return;
    if (at && at !== document.body && at !== range && at !== currentLocation) {
      close();
      return;
    }
    focusDestination(currentLocation, "return");
    if (currentLocation.localName === "iframe" && currentLocation.closest("lf-sample"))
      requestSampleRestore();
  };
  const stop = onCurrentLocation((at, cause) => {
    if (cause === "step") close();
    else if (at !== currentLocation) restoreFocus(at);
  });
  signal.addEventListener("abort", stop, { once: true });
  if (currentLocation.localName === "iframe") {
    window.addEventListener("focus", () => restoreFocus(null), { signal });
  } else {
    currentLocation.addEventListener(
      "blur",
      (event) => restoreFocus(event instanceof FocusEvent ? event.relatedTarget : null),
      { once: true, signal },
    );
  }
  return (_end: Event, completed: boolean) => {
    if (completed) restoreFocus(document.activeElement);
    else close();
    return close;
  };
}

// The model in the authored form: its fields and output slots.
const showing = (
  host: HTMLElement,
  args: ShowArgs,
  changes: Stream.Stream<ShowArgs>,
  telling: Telling,
) =>
  Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: Parameters<typeof says>[0] = (atom) => registry.get(atom);
      let latest = args;
      // What Leaf last said in each output, or null in one a page script writes itself.
      const saidIn = new WeakMap<Element, string | null>();
      const sayIn = (slot: Element, text: string) => {
        const last = saidIn.get(slot);
        if (last === null) return;
        const theirs = last !== undefined && slot.textContent !== last;
        saidIn.set(slot, theirs ? null : text);
        keeps(slot, "data-lf-gen", theirs ? null : "1");
        slot.toggleAttribute("data-lf-said", !theirs);
        if (!theirs) keepsText(slot, text);
      };

      const syncDom = (next: typeof args) => {
        const controls = fieldControls(host);
        const news: FieldControl[] = [];
        for (const field of next.fields) {
          const value = next.values[field.name] ?? null;
          const held = controls.get(field.name) ?? [];
          const aimed = next.aimed?.[field.name];
          const differs = aimed !== undefined && !same(aimed, value);
          for (const control of held) {
            // What the preset under the pointer or the keys would change.
            control.toggleAttribute(
              "data-lf-playground-aimed",
              differs && turns(field, control, value, aimed),
            );
          }
          const was = next.sent?.[field.name];
          const moved = field.sent && was !== undefined && !same(was, value);
          // Leaf carries what the user has not sent past the form, and nothing they have.
          const sent = field.sent && was !== undefined && !moved;
          for (const control of held) {
            control.toggleAttribute("data-lf-playground-changed", moved);
            const part =
              held.length > 1 ? `${field.name}=${control.value}` : field.name;
            keeps(control, "data-lf-carry", sent ? part : null);
          }
          if (!held.length) continue;
          if (!same(read(field, held), value)) write(field, held, value);
          const told = telling.told.has(field.name)
            ? telling.told.get(field.name)!
            : field.initial;
          if (same(told, value)) continue;
          telling.told.set(field.name, value);
          news.push(...held.filter((control) => turns(field, control, told, value)));
        }
        if (!next.interactive)
          for (const form of formsOf(host))
            for (const control of listedIn(host, form))
              control.toggleAttribute("disabled", true);
        for (const { node: slot, name } of slotsOf(host)) {
          if (!Object.hasOwn(next.values, name)) continue;
          // An <output> is a live region, and the control that changed it says its value.
          keeps(slot, "aria-live", "off");
          const said = slot.textContent;
          sayIn(slot, shown(next.values[name]));
          const sentence = slot.closest("lf-playground-output");
          if (sentence && said && said !== slot.textContent) showIn(sentence, slot);
          const was = next.sent?.[name];
          const moved = was !== undefined && !same(was, next.values[name]);
          keeps(slot, "data-lf-playground-was", moved ? shown(was) || "nothing" : null);
        }
        for (const control of news) {
          telling.now = control;
          for (const type of ["input", "change"])
            control.dispatchEvent(new Event(type, { bubbles: true }));
        }
        telling.now = null;
        readPage();
      };
      // A page script writes its words after the field they follow has drawn, so the
      // output's own changes read it again.
      const readPage = () => {
        const output = outputElementOf(host);
        const submits = submitsOf(host);
        const next = output ? [output, ...submits] : submits;
        if (
          next.length !== watched.length ||
          next.some((node, at) => node !== watched[at])
        ) {
          watched = next;
          rewritten.disconnect();
          for (const node of next)
            rewritten.observe(node, {
              attributes: true,
              childList: true,
              characterData: true,
              subtree: true,
            });
        }
        Queue.offerUnsafe(
          queue,
          Message.ReadPage({
            left: leftOut(host),
            instruction: output ? says(get, output, { format: "lines" }).trim() : "",
            showsOutput: output?.checkVisibility() ?? false,
            labels: submits.map(labelOn),
          }),
        );
      };
      let watched: readonly Element[] = [];
      const rewritten = yield* Effect.acquireRelease(
        Effect.sync(() => new MutationObserver(readPage)),
        (observer) => Effect.sync(() => observer.disconnect()),
      );

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;

          // Sync fields and outputs when a lazy child widget commits.
          host.addEventListener(
            "lf-layout",
            (event) => {
              if (event.target !== host) syncDom(latest);
            },
            { signal },
          );

          return () => controller.abort();
        }),
        (release) => Effect.sync(release),
      );

      let said: string | null = null;
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          latest = next;
          syncDom(next);
          const key = configurationJSON(next.values);
          if (key === said) return;
          said = key;
          layoutChanged(host);
        }),
      );
    }),
  );

/* Measures a form sticking above the preview in Leaf's layout, so that the preview's
 * sticky headers and keyboard landings clear it (`--lf-playground-controls-height`). */
const measuring = (host: HTMLElement, changes: Stream.Stream<ShowArgs>) =>
  Stream.callback<Msg>((queue) =>
    Effect.gen(function* () {
      const controls = () => host.querySelector<HTMLElement>(":scope > form");
      const measure = () => {
        const deck = controls();
        const height =
          deck &&
          getComputedStyle(deck).position === "sticky" &&
          getComputedStyle(deck).order === "0"
            ? Math.round(deck.getBoundingClientRect().height * 64) / 64
            : 0;
        Queue.offerUnsafe(queue, Message.MeasuredControls({ height }));
      };
      const observer = yield* Effect.acquireRelease(
        Effect.sync(() => sizeObserver(measure)),
        (obs) => Effect.sync(() => obs.disconnect()),
      );
      let watched: HTMLElement | null = null;
      const watch = () => {
        const deck = controls();
        if (deck === watched) return;
        observer.disconnect();
        watched = deck;
        if (deck) observer.observe(deck);
      };
      watch();
      yield* Stream.runForEach(changes, () => Effect.sync(watch));
    }),
  );

/** The Mount on `<lf-playground>`: it shows the model in the authored form, measures
 *  Leaf's own layout, and hears the user's edits and presses while interactive. */
export const Show = Mount.makeStream(
  "PlaygroundShow",
  { args: ShowArgs },
  (host: HTMLElement, args, changes) => {
    const telling: Telling = { now: null, told: new Map() };
    const shown = showing(host, args, changes, telling);
    if (!args.interactive) return shown;
    // The author reads a console warning as advice (`leaf page check`).
    if (args.nameless.length)
      console.warn(
        `<lf-playground${host.id ? ` id="${host.id}"` : ""}> doesn't send ${args.nameless.join(", ")}, which has no name. Give a field a name to send it, or form="" to leave it out of the form.`,
      );
    const heard = Stream.merge(shown, hearing(host, args, changes, telling));
    return host.hasAttribute("controls")
      ? Stream.merge(heard, measuring(host, changes))
      : heard;
  },
);

// ---------- drawing ----------

type Drawn = ReturnType<typeof drawSource<Msg>>;

/** The authored nodes as `drawSource` draws them, except those `draw` answers for, with
 *  `marks` on the elements it names. An element that holds none of either is drawn whole,
 *  and the words inside one stay bare text, as `drawSource` draws them. */
const drawWith = (
  h: Html.H<Msg>,
  nodes: readonly SourceNode[],
  own: ReadonlySet<SourceElement>,
  marks: ReadonlyMap<SourceNode, Record<string, string>>,
  draw: (node: SourceElement) => Drawn,
  arrange: (nodes: readonly SourceNode[], drawn: Drawn[]) => (Drawn | null)[],
): (Drawn | null)[] => {
  const holds = (node: SourceNode): boolean =>
    typeof node !== "string" &&
    (own.has(node) || marks.has(node) || node.children.some(holds));
  const walk = (node: SourceElement): Drawn => {
    if (own.has(node)) return draw(node);
    const attrs = marks.get(node) ?? {};
    if (!holds(node)) return drawSource(h, node, { attrs });
    return drawSource(h, node, {
      attrs,
      children: arrange(
        node.children,
        node.children.map((child) => (typeof child === "string" ? child : walk(child))),
      ),
    });
  };
  return arrange(
    nodes,
    nodes.map((node) => (typeof node === "string" ? drawSource(h, node) : walk(node))),
  );
};

const drawPreset = (
  h: Html.H<Msg>,
  node: SourceElement,
  { label, settings }: ParsedPreset,
  pressed: boolean,
) =>
  drawSource(h, node, {
    attrs: { role: "group", "aria-label": label },
    children: [
      ...drawSource(h, node.children),
      actionPress(
        h,
        "word",
        "lf-playground-preset",
        undefined,
        { key: `preset:${node.key}` },
        (press) =>
          press
            .attr("aria-pressed", pressed ? "true" : "false")
            .on("click", Message.PressedPreset({ settings }))
            .on("pointerenter", ({ pointerType }) =>
              pointerType === "touch" ? undefined : Message.AimedPreset({ settings }),
            )
            .on("pointerleave", Message.AimedPreset({ settings: null }))
            .on("focus", ({ focusVisible }) =>
              focusVisible ? Message.AimedPreset({ settings }) : undefined,
            )
            .on("blur", Message.AimedPreset({ settings: null }))
            .children(label),
      ),
    ],
  });

/** An authored reset button. While `says` names what a press does instead, its own words
 *  keep their room under those, so the button never shrinks, and with `room` for all it
 *  may say, as in Leaf's layout, it never grows. */
const drawReset = (
  h: Html.H<Msg>,
  node: SourceElement,
  attrs: Record<string, string | undefined>,
  says: string | null,
  room: readonly string[],
): Drawn => {
  if (node.tag === "input")
    return drawSource(h, node, {
      attrs: says === null ? attrs : { ...attrs, value: says },
    });
  if (says === null && !room.length) return drawSource(h, node, { attrs });
  return drawSource(h, node, {
    attrs,
    children: h.span
      .class("lf-playground-says")
      .attr("data-lf-gen", "1")
      .children(
        h.span
          .attrs({ "data-lf-unsaid": says === null ? undefined : "" })
          .attr("aria-hidden", says === null ? undefined : "true")
          .children(
            node.children.map((child) =>
              typeof child === "string" ? child : drawSource(h, child),
            ),
          ),
        says === null ? null : h.span.children(says),
        room.map((words) =>
          h.span.attrs({ "data-lf-unsaid": "", "aria-hidden": "true" }).children(words),
        ),
      ),
  });
};

// ---------- Playground component ----------

export const AgentName = UiAtom.share(Atom.make(agentName), {
  name: "Playground.agent",
});

export const Playground = Html.component({
  name: "Playground",
  props: Props,
  model: Model,
  message: Message,
  reads: { agent: AgentName },
}).make({
  init: ({ props }) => {
    const { fields } = parseForms(props);
    const defaults = fieldDefaults(fields);
    const initial: Model = {
      values: defaults,
      defaults,
      retained: {},
      keptKey: "",
      left: [],
      instruction: "",
      showsOutput: true,
      labels: [],
      controlsHeight: null,
      focusedSample: false,
      restoreSampleFocus: 0,
      aimed: null,
      cleared: null,
    };
    return restore(initial, fields, props).next;
  },
  update: {
    Edited: ($, { name, value }) => {
      const next = edited($.props, $.model, { [name]: value });
      return $.set(next).run(
        ...(hasUnsent(next) ? [Pause.make()] : []),
        ...keepUnsent($.props, next),
      );
    },
    Ended: ($) => {
      if (!hasUnsent($.model)) return $;
      const { retained, commands } = commit($.props, $.model);
      return $.evolve({ retained }).run(...commands);
    },
    ReadTune: ($) => {
      const { next, adopted } = restore($.model, parseForms($.props).fields, $.props);
      return $.set(next).run(
        ...(!adopted && hasUnsent(next) && $.props.state?.tune?.available
          ? [Pause.make()]
          : []),
        ...keepUnsent($.props, next),
      );
    },
    TuneAdmitted: ($, { values }) => {
      const entries = Object.entries($.model.retained);
      if (!entries.length) return $;
      const retained = Object.fromEntries(
        entries.filter(
          ([name, needsSend]) => needsSend || !same($.model.values[name], values[name]),
        ),
      );
      if (Object.keys(retained).length === entries.length) return $;
      const next = { ...$.model, retained };
      return $.set(next).run(...keepUnsent($.props, next));
    },
    // A preset's values are edits, recorded as the press ends (Ended) or, where the page
    // can't record yet, once it can (ReadTune).
    PressedPreset: ($, { settings }) => {
      const next = edited($.props, $.model, settings);
      return $.set(next).run(...keepUnsent($.props, next));
    },
    AimedPreset: ($, { settings }) => $.evolve({ aimed: settings }),
    WasReset: ($, { names }) => {
      const held = picked($.model.values, names);
      const start = picked($.model.defaults, names);
      const next = edited($.props, $.model, start);
      const { retained, commands } = commit($.props, next);
      const cleared = same(held, start) ? null : held;
      return $.set({ ...next, retained, cleared }).run(...commands);
    },
    WentBack: ($, { names }) => {
      const back = wayBack($.props, $.model, names);
      if (!back) return $;
      const next = edited($.props, $.model, back.to);
      const { retained, commands } = commit($.props, next);
      return $.set({ ...next, retained }).run(...commands);
    },
    Submitted: ($, { left, button, says }) => {
      const { props, model } = $;
      const forms = parseForms(props);
      const standing = standingChoice(props, model, forms);
      const pressed = forms.submits[button];
      const again = standing?.chosen && standing.button === pressed;
      if (again || !pressed || !verbOf(props.state, "choose")?.available) return $;
      const { retained, commands } = commit(props, model);
      const names = sentNames(props).filter((name) => !left.includes(name));
      const { name, value = "" } = pressed.attrs;
      return $.evolve({ retained, cleared: null }).run(
        ...commands,
        RecordAction.make({
          verb: "choose",
          detail: {
            values: {
              ...picked(model.values, names),
              ...(name && { [name]: value }),
            },
            changed: names.filter(
              (name) => !same(model.values[name], model.defaults[name]),
            ),
            ...(name && { says: { [name]: says } }),
            ...(model.instruction && { instruction: model.instruction }),
          },
          says: name ? `Chose “${says}”` : `Sent ${named(props)}`,
        }).pipe(Command.asNoop),
      );
    },
    PressedSubmit: ($, { button }) => $.run(ActOnForm.make({ button })),
    PressedUndo: ($) =>
      $.run(
        FocusStanding.make(),
        TakeBack.make({ verb: "choose" }).pipe(Command.asNoop),
      ),
    PressedReset: ($) => $.run(ActOnForm.make({ button: null })),
    CollectedSampleFocus: ($, { reports }) =>
      $.evolve({ focusedSample: reports.some((report) => report.focusedSample) }),
    RestoreSampleFocus: ($) =>
      $.evolve({ restoreSampleFocus: $.model.restoreSampleFocus + 1 }),
    ReadPage: ($, { left, instruction, showsOutput, labels }) => {
      const { model } = $;
      return same(
        [left, instruction, showsOutput, labels],
        [model.left, model.instruction, model.showsOutput, model.labels],
      )
        ? $
        : $.evolve({ left, instruction, showsOutput, labels });
    },
    MeasuredControls: ($, { height }) =>
      $.model.controlsHeight === height ? $ : $.evolve({ controlsHeight: height }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make(
      "PlaygroundTune",
      [
        configurationJSON(parseForms(props).fields),
        configurationJSON(tuneValues(props.state)),
        configurationJSON(keptUnsent(props.kept)),
        Boolean(props.state?.tune?.available),
      ],
      () => Stream.make(Message.ReadTune()),
    ),
    !props.exhibit && hasUnsent(model) && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const { agent } = h.reads;
    const interactive = !props.exhibit;
    const forms = parseForms(props);
    const { fields, submits, resets, presets, output } = forms;
    const children = props.children ?? [];
    const choose = verbOf(props.state, "choose");
    const standing = interactive ? standingChoice(props, model, forms) : null;
    const chosen = standing?.chosen ?? false;
    const stands = chosen
      ? `✓ Sent to ${agent}`
      : standing
        ? `Changes not sent to ${agent} yet`
        : `Not sent to ${agent} yet`;
    // What a press on this button does with the choice in force, or null with none.
    const standsOn = (node: SourceElement | undefined) =>
      !standing || node !== standing.button ? null : chosen ? "chosen" : "edited";
    const labelOf = (node: SourceElement) =>
      model.labels[submits.indexOf(node)] ?? sourceText(node).trim();
    const ready = Boolean(choose?.available);
    const [first] = submits;
    const answer = standing?.button?.attrs.name ? standing.button : null;
    const refused = first && choose?.unavailable;
    // A copy with nobody to send to says so here, where a finger reads it too.
    const note =
      refused && !chosen
        ? `Can’t send: ${refused}`
        : chosen && standing?.says
          ? `✓ Sent “${standing.says}” to ${agent}`
          : standing
            ? stands
            : null;
    const saidAbove = model.showsOutput && !(refused && !chosen);
    const undoable = chosen && ready && Boolean(choose?.undoable);
    const formNames = fields.flatMap(({ name, sent }) => (sent ? [name] : []));
    const back = wayBack(props, model, formNames);
    // Each submit button answers the playground's question by its digit in the form's
    // order. On Me offers it too, as an option group's, where the user would send nothing
    // there that they haven't seen: an answer whose form starts empty, since anything in
    // it since is theirs, and an action whose form has no fields, since they are what it
    // sends. Otherwise On Me leads to the page, and the digit works in the playground.
    // The page's own buttons show no digit, which `?` lists.
    const rows: DrawnRow<Msg>[] = !first
      ? []
      : [
          ...submits.map((node, button): DrawnRow<Msg> => {
            const answers = Boolean(node.attrs.name);
            const offered = answers
              ? forms.startsEmpty
              : !fields.some(({ sent }) => sent);
            const digit = button < 9 ? [String(button + 1)] : [];
            return {
              id: button ? `playground.choose-${button + 1}` : "playground.choose",
              ...(offered
                ? { contextKeys: digit, decision: true, commits: !answers }
                : { keys: digit }),
              title: labelOf(node),
              chosen: standsOn(node) !== null,
              when: ready,
              message: Message.PressedSubmit({ button }),
            };
          }),
          {
            id: "playground.reset",
            keys: ["Alt+0"],
            title: back?.says ?? "Reset",
            message: back
              ? Message.WentBack({ names: formNames })
              : Message.PressedReset(),
          },
        ];
    const attributes: Record<string, string> = {};
    const properties: Record<string, string> = {};
    for (const field of fields) {
      const held = model.values[field.name];
      const value = words(held === undefined ? field.initial : held);
      const property = `--lf-playground-field-${field.name}`;
      const declared = field.quoted ? JSON.stringify(value) : value;
      attributes[`data-lf-playground-field-${field.name}`] = value;
      if (declares(property, declared)) properties[property] = declared;
    }
    const show = Show({
      interactive,
      fields,
      children,
      values: model.values,
      aimed: model.aimed,
      sent: standing?.against ?? null,
      focusedSample: model.focusedSample,
      nameless: forms.nameless,
    });
    // Leaf's own layout gives the form's buttons Leaf's faces, and scrolls the form and,
    // where it is alone, the preview.
    const marks = new Map<SourceNode, Record<string, string>>();
    const laidOut = interactive && Object.hasOwn(props.attrs ?? {}, "controls");
    const face = (node: SourceElement, role: "commit" | "word") =>
      laidOut ? { class: actionClass(role, node.attrs.class) } : {};
    if (laidOut) {
      const blocks = children.filter(
        (node): node is SourceElement =>
          typeof node !== "string" && !Object.hasOwn(node.attrs, "hidden"),
      );
      const deck = blocks.find(({ tag }) => tag === "form");
      const [preview, ...more] = blocks.filter(
        ({ tag }) => !["form", "lf-playground-output", "details"].includes(tag),
      );
      if (deck) marks.set(deck, { "data-lf-scroll": "controls" });
      if (preview && !more.length) marks.set(preview, { "data-lf-scroll": "preview" });
    }
    if (interactive && first && output)
      marks.set(output, {
        "data-lf-playground-lead": chosen ? stands : `${stands}:`,
      });
    // The footer of Leaf's layout holds the line's room from the start, since its buttons
    // stand on it. Every node there stands in a box of Leaf's, so none has a box beside it
    // that the page's own `:first-child` would count.
    const boxed = laidOut && forms.finish?.tag === "footer";
    const line =
      interactive && first && (note || boxed)
        ? h.span
            .class("lf-chrome", "lf-playground-note")
            .attrs({
              "data-lf-gen": "1",
              "data-lf-playground-note":
                note === null ? "none" : saidAbove ? "said" : "",
            })
            .children(
              h.span.children(note ?? stands),
              undoable &&
                actionPress(
                  h,
                  "inline",
                  "lf-playground-undo",
                  undefined,
                  { key: "undo" },
                  (press) => press.on("click", Message.PressedUndo()).children("Undo"),
                ),
            )
        : null;
    const box = (name: string, nodes: readonly (Drawn | null)[]) =>
      h.div.class(name).attr("data-lf-gen", "1").children(nodes);
    const arrange = (
      nodes: readonly SourceNode[],
      drawn: Drawn[],
    ): (Drawn | null)[] => {
      if (!interactive || !first) return drawn;
      if (boxed && nodes === forms.finish?.children) {
        const at = nodes.indexOf(first);
        const sending = (index: number) =>
          submits.some((node) => node === nodes[index]);
        return [
          box("lf-playground-part", drawn.slice(0, Math.max(at, 0))),
          box("lf-playground-sends", [
            ...drawn.filter((_, index) => sending(index)),
            line,
          ]),
          box(
            "lf-playground-part",
            drawn.filter((_, index) => index > at && !sending(index)),
          ),
        ];
      }
      if (boxed || nodes !== children) return drawn;
      const holds = (node: SourceNode): boolean =>
        node === first || (typeof node !== "string" && node.children.some(holds));
      const at = nodes.findIndex(holds) + 1;
      return [...drawn.slice(0, at), line, ...drawn.slice(at)];
    };
    return drawRoot(h, (root) =>
      root
        .ref(PlaygroundRoot)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": standing
            ? JSON.stringify(standing.values)
            : undefined,
          "data-lf-playground-edited": standing && !chosen ? "" : undefined,
        })
        .style({
          ...properties,
          ...(model.controlsHeight !== null && {
            "--lf-playground-controls-height": `${model.controlsHeight}px`,
          }),
        })
        .onMount(show)
        .children(
          withKeys(h, { title: "In a playground", rows, at: "host" }, () =>
            SampleHostScope(h, {
              props: {
                appearance: { attributes, properties },
                restoreSampleFocus: model.restoreSampleFocus,
              },
              onEmit: (message) => message,
              view: () =>
                contents(h, [
                  ...drawWith(
                    h,
                    children,
                    new Set(
                      interactive
                        ? [...submits, ...resets.keys(), ...presets.keys()]
                        : [],
                    ),
                    marks,
                    (node) => {
                      const preset = presets.get(node);
                      if (preset)
                        return drawPreset(
                          h,
                          node,
                          preset,
                          Object.entries(preset.settings).every(([name, value]) =>
                            same(model.values[name], value),
                          ),
                        );
                      const cleared = resets.get(node);
                      if (cleared) {
                        const undoes = wayBack(props, model, cleared)?.says ?? null;
                        return drawReset(
                          h,
                          node,
                          {
                            [BACK]: undoes === null ? undefined : "",
                            ...face(node, "word"),
                          },
                          undoes,
                          laidOut ? [UNDO_CHANGES, UNDO_RESET] : [],
                        );
                      }
                      return drawSource(h, node, {
                        attrs: {
                          [STANDING]:
                            standsOn(node) ?? (refused && !standing ? "refused" : ""),
                          "aria-pressed": node.attrs.name
                            ? String(node === answer)
                            : undefined,
                          "aria-disabled": ready ? undefined : "true",
                          ...face(node, "commit"),
                        },
                      });
                    },
                    arrange,
                  ),
                ]),
            }),
          ),
        ),
    );
  },
});

const leaving = Subscription.make(
  "PlaygroundLeave",
  Stream.callback<Msg>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const leave = () => Queue.offerUnsafe(queue, Message.Ended());
        document.addEventListener(
          "visibilitychange",
          () => document.visibilityState === "hidden" && leave(),
          { signal: controller.signal },
        );
        window.addEventListener("pagehide", leave, {
          signal: controller.signal,
        });
        return controller;
      }),
      (controller) => Effect.sync(() => controller.abort()),
    ),
  ),
);

export default defineWidget("lf-playground", Playground, {
  kept: ["unsent"],
  answered: (state: WidgetState) => recordedChoice(state) !== null,
  answerWords(value: unknown) {
    if (!isRecord(value) || !isRecord(value.values)) return "";
    const { values, instruction } = value;
    const says = isRecord(value.says) ? value.says : {};
    const sent =
      typeof instruction === "string"
        ? instruction
        : Object.entries(values as Configuration)
            .map(([name, item]) => [name, words(item, ", ")] as const)
            .filter(([name, said]) => said && !(name in says))
            .map(([name, said]) => `${name}: ${said}`)
            .join(", ");
    return [...Object.values(says), sent].filter(Boolean).join(" · ");
  },
});
