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
 *   pressed while its value is the choice in force. One without gives its place to the
 *   note that says the form is sent, until something changes.
 * - A reset button reads Undo changes while there are changes to what was sent, and Undo
 *   reset or Undo preset straight after either replaced what the user had set. Otherwise
 *   it resets. A preset pressed again puts back what the user had before the presets.
 * - `<lf-playground-output>` says above its words whether the agent has them, and strikes
 *   the value sent beside each one that has changed since. Where the page shows no such
 *   words, a line after the form's buttons says it, beside Undo.
 *
 * - Fields, buttons and presets are read from Source, so the first draw is right. From
 *   then on the form itself says which fields it has and what they hold (`readForm`), so
 *   what is sent is what the page shows, whoever set it.
 * - Each value stands on `<lf-playground>` (`data-lf-playground-field-*` and
 *   `--lf-playground-field-*`) and reaches live samples through `SampleHostShare`. Where
 *   Leaf sets a control itself (a preset, a reload, Undo, another tab), it sends the
 *   control's `input` and `change`, so a page script listening to its form follows.
 * - A control starts on the value its author's markup gives it, or the one the page's own
 *   scripts leave there as the page loads (`filled`).
 * - What a person set or typed is theirs, and an author's value fills only a control they
 *   never touched. A control put back to the author's value counts as untouched,
 *   unless they last sent another value for it.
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
  afterPresentation,
  agentName,
  drawnFrom,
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
import { holdsSecret } from "/runtime/lib/secret-field.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";

type Json = Schema.Json;
type Configuration = Readonly<Record<string, Json>>;

const CSS_NAME = /^[\w-]+$/;
const PAUSE_MS = 1000;
// The time two presses may be apart and count as one double press, as systems set it.
const DOUBLE_MS = 500;
const ONE_PRESS = [
  ".lf-playground-preset",
  'button[type="reset"]',
  'label:has(> input:is([type="checkbox"], [type="radio"]))',
  'input:is([type="checkbox"], [type="radio"], [type="range"])',
].join(", ");
const UNHELD = new Set(["button", "submit", "reset", "image", "file"]);
// Whether a field's words never leave it, by its `type` and `autocomplete`.
const unheld = (type = "", autocomplete = "") =>
  UNHELD.has(type.toLowerCase()) || holdsSecret(type, autocomplete);
const TYPED = new Set(["text", "search", "url", "email", "tel"]);
// What a press on a reset button does instead of the author's words for it.
const UNDO_CHANGES = "Undo changes";
const UNDO_RESET = "Undo reset";
const UNDO_PRESET = "Undo preset";
// On each button that sends the form: whether the choice it sent stands.
const STANDING = "data-lf-playground-submit";
// On a reset button that would undo rather than reset.
const BACK = "data-lf-playground-back";
// On the note while it stands in the place of the button that sent the form.
const PLACED = "data-lf-playground-placed";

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

/** Whether a field holding `value` reads as empty. */
const blank = (value: Json) => !words(value === false ? null : value).trim();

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
  "texts",
]);

const Field = Schema.Struct({
  name: Schema.String,
  kind: FieldKind,
  quoted: Schema.Boolean,
  /** Whether it belongs to the form the submit button sends. */
  sent: Schema.Boolean,
  /** Whether every control of it is disabled, so that the form leaves it out. */
  disabled: Schema.Boolean,
  options: Schema.Array(Schema.String),
  input: Schema.NullOr(Schema.Record(Schema.String, Schema.String)),
  initial: Schema.Json,
});
type Field = typeof Field.Type;
/** Each field a page's script set as the page loaded: its markup's value and the script's. */
const Filled = Schema.Record(
  Schema.String,
  Schema.Struct({ from: Schema.Json, to: Schema.Json }),
);
type FieldControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attributes = Readonly<Record<string, string>>;

const isControl = (node: Node | string): node is FieldControl =>
  node instanceof HTMLInputElement ||
  node instanceof HTMLSelectElement ||
  node instanceof HTMLTextAreaElement;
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

const enabled = (control: Element) => !control.matches(":disabled");

/** What a field's controls hold, typed, as the browser would send them: a disabled one
 *  holds nothing unless all are. */
function read(kind: Field["kind"], all: readonly FieldControl[]): Json {
  const controls = all.some(enabled) ? all.filter(enabled) : all;
  const picked = () =>
    optionsOf(controls)
      .filter((option) => option.selected && enabled(option))
      .map((option) => option.value);
  switch (kind) {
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
      return Object.freeze(picked());
    case "select":
      return picked()[0] ?? "";
    case "texts":
      return Object.freeze(controls.map((control) => control.value));
    default:
      return controls[0]?.value ?? "";
  }
}

const kindOf = ([first, ...others]: readonly FieldControl[]): Field["kind"] => {
  const every = (type: string) =>
    [first, ...others].every((each) => each?.type === type);
  if (every("radio")) return "radios";
  // A box with a `value` is one of a list, though its author has taken the others away.
  if (every("checkbox"))
    return others.length || first?.hasAttribute("value") ? "checkboxes" : "checkbox";
  if (others.length) return "texts";
  if (first instanceof HTMLSelectElement) return first.multiple ? "multiple" : "select";
  return every("range") || every("number") ? "number" : "text";
};

// What the browser says controls start on, as it does when it resets their form.
function startOf(kind: Field["kind"], controls: readonly FieldControl[]) {
  const copies = controls.map((control) => control.cloneNode(true) as FieldControl);
  // One that names its form would not join this one.
  for (const copy of copies) copy.removeAttribute("form");
  const form = document.createElement("form");
  form.append(...copies);
  formMembers.reset.call(form);
  return read(kind, copies);
}

function fieldOf(
  name: string,
  controls: readonly FieldControl[],
  sent: boolean,
  start?: Json,
): Field {
  const kind = kindOf(controls);
  const input =
    kind === "number" || kind === "text" ? inputsOf(controls)[0] : undefined;
  const shape = ["type", "min", "max", "step", ...(kind === "number" ? ["value"] : [])];
  return {
    name,
    kind,
    quoted: (kind === "text" && (!input || TYPED.has(input.type))) || kind === "texts",
    sent,
    disabled: !controls.some(enabled),
    options:
      kind === "radios" || kind === "checkboxes"
        ? controls.map((control) => control.value)
        : optionsOf(controls).map((option) => option.value),
    input: input
      ? Object.fromEntries(
          shape.flatMap((each) =>
            input.hasAttribute(each) ? [[each, input.getAttribute(each)!]] : [],
          ),
        )
      : null,
    initial: start === undefined ? startOf(kind, controls) : start,
  };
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
    case "texts":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    default:
      return (
        typeof value === "string" &&
        (!field.input || probe(field.input, value).value === value)
      );
  }
}

/** What a field holds of a value: all it can, the picks a list still has, or else what it
 *  starts on. */
function fitted(field: Field, value: unknown): Json {
  if (holds(field, value)) return value as Json;
  const { kind, options, initial } = field;
  const left =
    (kind === "checkboxes" || kind === "multiple") && Array.isArray(value)
      ? options.filter((option) => value.includes(option))
      : [];
  return left.length ? Object.freeze(left) : initial;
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
    case "texts":
      controls.forEach((control, at) => {
        control.value = Array.isArray(value) ? words(value[at]) : "";
      });
      return;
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

const MAKES: Readonly<Record<string, () => HTMLElement>> = {
  input: () => document.createElement("input"),
  select: () => document.createElement("select"),
  textarea: () => document.createElement("textarea"),
  optgroup: () => document.createElement("optgroup"),
  option: () => document.createElement("option"),
};

/** The control a Source element would be, for what it starts on: of anything else inside
 *  one, such as an option's icon, only the words and options count. */
const made = (node: SourceNode): (Node | string)[] => {
  if (typeof node === "string") return [node];
  const children = node.children.flatMap(made);
  const element = MAKES[node.tag]?.();
  if (!element) return children;
  for (const [name, value] of Object.entries(node.attrs))
    element.setAttribute(name, value);
  element.append(...children);
  return [element];
};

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
  (["input", "textarea"].includes(node.tag) &&
    !unheld(node.attrs.type, node.attrs.autocomplete));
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
  for (const { node } of submitting) {
    const { name } = node.attrs;
    if (name && names.has(name))
      throw new Error(`${name} names both a field and a submit button`);
  }
  for (const { node, form } of owned) {
    const name = node.attrs.name!;
    if (form === sent && name && attrOf(node, "type") === "file")
      throw new Error(`field ${name} is a file, which a choice can't hold`);
    if (!isField(node) || (form !== sent && names.has(name))) continue;
    controls.set(name, [...(controls.get(name) ?? []), node]);
  }
  const fields = [...controls].map(([name, each]) => {
    const field = fieldOf(name, each.flatMap(made).filter(isControl), names.has(name));
    if (
      field.kind === "texts" &&
      each.some((node) => /^(radio|checkbox)$/.test(attrOf(node, "type")))
    )
      throw new Error(`field ${name} names a radio or checkbox and another control`);
    const again = field.options.find((value, at, all) => all.indexOf(value) < at);
    if (/^(radios|checkboxes)$/.test(field.kind) && again !== undefined)
      throw new Error(
        `field ${name} has two controls of value ${again}; give each a value of its own`,
      );
    return field;
  });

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
      throw new Error(
        `<output for="${name}"> names no field, or one with no value to show, such as a password`,
      );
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
  const values = choice.detail.values as Configuration;
  const says = isRecord(choice.detail.says) ? choice.detail.says : {};
  return {
    values,
    says: Object.values(says).map(String)[0] ?? null,
    // The button that sent it, where it has a name.
    answer: picked(values, Object.keys(says)),
  };
}

/** Whether a value set for a field differs from the one last sent for it, so that the user
 *  has gone back on what they sent, and it is theirs though the page may hold it too. */
function changedSinceSent(
  state: WidgetState | undefined,
  name: string,
  value: Json | undefined,
) {
  const sent = recordedChoice(state)?.values;
  return sent !== undefined && Object.hasOwn(sent, name) && !same(sent[name], value);
}

function tuneValues(state: WidgetState | undefined) {
  const tune = verbOf(state, "tune");
  return tune?.action && isRecord(tune.detail.values) ? tune.detail.values : null;
}

// ---------- messages & model ----------

const Props = Schema.Struct(widgetProps);
type Props = typeof Props.Type;

const Configuration = Schema.Record(Schema.String, Schema.Json);

export const PlaygroundMessage = UiSchema.TaggedEnum({
  // The fields the form has now, where they have changed, and the values that the user or
  // a script gave.
  ReadForm: { fields: Schema.NullOr(Schema.Array(Field)), edits: Configuration },
  Ended: {},
  ReadTune: {},
  TuneAdmitted: { values: Configuration },
  PressedPreset: { settings: Configuration },
  AimedPreset: { settings: Schema.NullOr(Configuration) },
  // The form's own events. The button that sent it reads `says`, and a named one is sent
  // with the fields, as `instruction` is, the words the page showed at the press.
  Submitted: {
    name: Schema.String,
    value: Schema.String,
    says: Schema.String,
    instruction: Schema.String,
  },
  WasReset: { names: Schema.Array(Schema.String) },
  /** The page's scripts have run: the form's fields as its markup starts them, and what
   *  the scripts have left in those they set. */
  RanScripts: { fields: Schema.Array(Field), filled: Filled },
  // A press on a reset button while it undoes, with its form's fields.
  WentBack: { names: Schema.Array(Schema.String) },
  // The keys for a submit button and Reset, and an answer given from On Me, which act on
  // the form itself.
  PressedSubmit: { button: Schema.Number },
  PressedUndo: {},
  PressedReset: {},
  CollectedSampleFocus: { reports: Schema.Array(SampleFocusReport) },
  ReadPage: {
    showsOutput: Schema.Boolean,
    noteWidth: Schema.Number,
    labels: Schema.Array(Schema.String),
    shut: Schema.Array(Schema.Boolean),
    startsEmpty: Schema.Boolean,
  },
  MeasuredControls: { height: Schema.Number, foot: Schema.Number },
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
  // The form's fields as last read from it, while the page draws this Source.
  live: Schema.NullOr(
    Schema.Struct({ children: SourceNodes, fields: Schema.Array(Field) }),
  ),
  // Locally edited fields retained until the server admits them: `true` means unsent
  // (waiting to commit), `false` means sent (in flight or kept after a refusal).
  retained: Schema.Record(Schema.String, Schema.Boolean),
  keptKey: Schema.String,
  // What the page last showed (`ReadPage`).
  showsOutput: Schema.Boolean,
  noteWidth: Schema.Number,
  labels: Schema.Array(Schema.String),
  // The submit buttons that are disabled.
  shut: Schema.Array(Schema.Boolean),
  // Whether every field of the form that is sent starts empty and may stay so.
  startsEmpty: Schema.Boolean,
  controlsHeight: Schema.NullOr(Schema.Number),
  footHeight: Schema.Number,
  focusedSample: Schema.Boolean,
  restoreSampleFocus: Schema.Number,
  // What the page's scripts left in fields as the page loaded, or null until they have run.
  filled: Schema.NullOr(Filled),
  // The unsent edits the page opened with, kept until then.
  arrived: Configuration,
  // The preset the pointer rests on or the keyboard reached, whose picks the form marks.
  aimed: Schema.NullOr(Configuration),
  // What the last reset or preset replaced, and what it left there.
  replaced: Schema.NullOr(
    Schema.Struct({ says: Schema.String, had: Configuration, left: Configuration }),
  ),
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
      if (button === null) submit?.form && formMembers.reset.call(submit.form);
      else if (submit?.form && enabled(submit))
        formMembers.requestSubmit.call(submit.form, submit);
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

/** The values that aren't the page's own, which are the user's or a script's. */
const differing = (values: Configuration, defaults: Configuration): Configuration =>
  picked(
    values,
    Object.keys(values).filter((name) => !same(values[name], defaults[name])),
  );

/** The fields the form has, each starting on what the page's scripts left in it while its
 *  markup still gives the value they replaced. */
const fieldsOf = (
  props: Props,
  { live, filled }: Pick<Model, "live" | "filled">,
): readonly Field[] =>
  (live?.children === props.children && live
    ? live.fields
    : parseForms(props).fields
  ).map((field) => {
    const left = filled?.[field.name];
    return left && same(left.from, field.initial)
      ? { ...field, initial: left.to }
      : field;
  });

const sentNames = (props: Props, model: Model) =>
  fieldsOf(props, model).flatMap(({ name, sent }) => (sent ? [name] : []));

// What the log doesn't hold: the edits waiting to be recorded, and what the user set in a
// form that isn't sent.
const unrecorded = (props: Props, model: Model) =>
  picked(
    model.values,
    fieldsOf(props, model).flatMap(({ name, sent }) =>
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

/** Whether the author has ended the question, after which nothing is owed: a press still
 *  sends, and Leaf no longer says what has changed since the last one. */
const settled = ({ attrs }: Props) => Object.hasOwn(attrs ?? {}, "settled");

// What the undo notice calls the choice.
const named = ({ attrs }: Props) => (attrs?.label ? `“${attrs.label}”` : "your choice");

/** The model with these fields set by the user, those the form sends waiting to be
 *  recorded. */
const edited = (props: Props, model: Model, set: Configuration): Model => ({
  ...model,
  values: { ...model.values, ...set },
  retained: {
    ...model.retained,
    ...Object.fromEntries(
      sentNames(props, model).flatMap((name) =>
        Object.hasOwn(set, name) ? [[name, true]] : [],
      ),
    ),
  },
});

const fieldDefaults = (fields: readonly Field[]): Configuration =>
  Object.fromEntries(fields.map(({ name, initial }) => [name, initial]));

function restore(model: Model, props: Props) {
  const fields = fieldsOf(props, model);
  const defaults = fieldDefaults(fields);
  const sent = fields.filter((field) => field.sent).map(({ name }) => name);
  const recorded = { ...picked(defaults, sent), ...tuneValues(props.state) };
  const kept = keptUnsent(props.kept);
  const keptKey = configurationJSON(kept);
  // Adopt what another copy or a remount left in Kept when it differs from local edits.
  const local = unrecorded(props, model);
  const adopted = keptKey !== model.keptKey && !same(local, kept);
  // Only TuneAdmitted clears sent edits, even when an optimistic tune matches them.
  const needsSend = (name: string) => adopted || model.retained[name] === true;
  const edits = Object.entries(adopted ? kept : local).filter(
    ([name, value]) =>
      !(sent.includes(name) && needsSend(name) && same(recorded[name], value)),
  );
  // One put back to the page's value follows the author, even while the log still holds
  // what the user had set, unless they last sent another.
  const follows = ([name, value]: [string, Json]) =>
    needsSend(name) &&
    same(value, model.defaults[name]) &&
    Object.hasOwn(defaults, name) &&
    !changedSinceSent(props.state, name, value);
  const candidate = {
    ...recorded,
    ...Object.fromEntries(
      edits.map((edit) => [edit[0], follows(edit) ? defaults[edit[0]]! : edit[1]]),
    ),
  };
  const retained = Object.fromEntries(
    edits.flatMap(([name]) => (sent.includes(name) ? [[name, needsSend(name)]] : [])),
  );
  const values = Object.fromEntries(
    fields.map((field) => [field.name, fitted(field, candidate[field.name])]),
  );
  return { next: { ...model, defaults, values, retained, keptKey }, adopted };
}

function commit(props: Props, model: Model) {
  const stop = Command.interrupt(Pause);
  const names = sentNames(props, model);
  const held = picked(model.values, names);
  const recorded = tuneValues(props.state) ?? {};
  // What the user set: a value the page hasn't, one they changed after sending another, or
  // one the log holds that this gesture leaves alone. The rest follow the page's next
  // version.
  const values = picked(
    held,
    names.filter(
      (name) =>
        !same(held[name], model.defaults[name]) ||
        (Object.hasOwn(model.retained, name)
          ? changedSinceSent(props.state, name, held[name])
          : Object.hasOwn(recorded, name)),
    ),
  );
  if (!props.state?.tune?.available || same(values, recorded)) {
    // Drop only unsent entries that now match recorded state; keep any already-sent
    // (`false`) entries until server admission confirms them.
    const retained = Object.fromEntries(
      Object.entries(model.retained).filter(
        ([name, needsSend]) =>
          !needsSend || !same(held[name], { ...model.defaults, ...recorded }[name]),
      ),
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
          delivery === "admitted"
            ? Message.TuneAdmitted({ values: held })
            : Component.noop,
        ),
      ),
    ],
  };
}

// What the form would send now: the fields it has that aren't disabled.
const sending = (props: Props, model: Model): Configuration =>
  picked(
    model.values,
    fieldsOf(props, model).flatMap(({ name, sent, disabled }) =>
      sent && !disabled ? [name] : [],
    ),
  );

// The recorded choice, whether the form as it stands is all in it, and the button that
// sent it. A field added since isn't in it, and one that has gone no longer counts.
function standingChoice(props: Props, model: Model) {
  const recorded = recordedChoice(props.state);
  if (!recorded) return null;
  const { submits } = parseForms(props);
  const { values } = recorded;
  return {
    ...recorded,
    chosen: Object.entries(sending(props, model)).every(
      ([name, value]) => Object.hasOwn(values, name) && same(values[name], value),
    ),
    button:
      submits.find(
        ({ attrs }) => attrs.name && values[attrs.name] === (attrs.value ?? ""),
      ) ?? submits.find(({ attrs }) => !attrs.name),
  };
}

const replacing = (says: string, model: Model, had: Configuration) => ({
  says,
  had,
  left: picked(model.values, Object.keys(had)),
});

const justReplaced = ({ replaced, values }: Model) =>
  replaced && same(picked(values, Object.keys(replaced.left)), replaced.left)
    ? replaced
    : null;

/** What a reset button of a form holding `names` undoes instead of resetting: the reset
 *  or preset just pressed, or the changes made since the choice was sent. */
function wayBack(props: Props, model: Model, names: readonly string[]) {
  const { values, defaults } = model;
  const fields = fieldsOf(props, model);
  const last = justReplaced(model);
  const lost = Object.keys(last?.had ?? {});
  if (
    last &&
    lost.every((name) => names.includes(name)) &&
    !same(last.had, picked(defaults, lost))
  )
    return { says: last.says, to: last.had };
  const recorded = recordedChoice(props.state);
  if (!recorded || settled(props)) return null;
  const sent = Object.fromEntries(
    fields.flatMap((field) =>
      field.sent &&
      names.includes(field.name) &&
      Object.hasOwn(recorded.values, field.name)
        ? [[field.name, fitted(field, recorded.values[field.name])]]
        : [],
    ),
  );
  return Object.entries(sent).some(([name, value]) => !same(value, values[name]))
    ? { says: UNDO_CHANGES, to: sent }
    : null;
}

// ---------- DOM helpers for Mounts ----------

const belongsTo = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-exhibit]") === host;

// A field may be named as one of its form's own members, which it then hides.
const formMembers = window.HTMLFormElement.prototype;
const elementsIn = (form: HTMLFormElement) => [
  ...(Object.getOwnPropertyDescriptor(formMembers, "elements")!.get!.call(
    form,
  ) as HTMLFormControlsCollection),
];

type Listed = FieldControl | HTMLButtonElement;
const isListed = (node: Element): node is Listed =>
  node.matches("button, input, select, textarea");

const formsOf = (host: HTMLElement) =>
  [...host.querySelectorAll("form")].filter((form) => belongsTo(host, form));

/** The form's own controls, wherever they stand in the playground. */
const listedIn = (host: HTMLElement, form: HTMLFormElement) =>
  elementsIn(form).filter(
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

// A field its author wrote for a secret stays one whatever a script makes of it.
const sendsNothing = (control: FieldControl) => {
  if (control instanceof HTMLSelectElement) return false;
  const { type, autocomplete } = drawnFrom(control)?.attrs ?? {};
  return (
    unheld(control.type, control.getAttribute("autocomplete") ?? "") ||
    holdsSecret(type, autocomplete)
  );
};

function fieldControls(host: HTMLElement) {
  const sent = submitOf(host)?.form;
  const listed = formsOf(host).flatMap((form) =>
    elementsIn(form)
      .filter(isControl)
      .filter((control) => control.name && !sendsNothing(control)),
  );
  const names = new Set(
    listed.flatMap(({ name, form }) => (form === sent ? [name] : [])),
  );
  // Forms that aren't sent share a name's field, as Source reads them.
  return Map.groupBy(
    listed.filter(({ name, form }) => form === sent || !names.has(name)),
    ({ name }) => name,
  );
}

/** The fields the form has now, with what each holds. One among `known` keeps the value it
 *  started on, which the browser forgets for a hidden input that a script sets. */
const readForm = (host: HTMLElement, known: readonly Field[]) => {
  const sent = submitOf(host)?.form;
  return [...fieldControls(host)].map(([name, controls]) => {
    const field = fieldOf(
      name,
      controls,
      controls[0]?.form === sent,
      known.find((each) => each.name === name)?.initial,
    );
    return { field, controls, value: read(field.kind, controls) };
  });
};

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

/** The author's own words in each `<output>` whose `for` is `named`. */
const authoredIn = (nodes: readonly SourceNode[], named: string | null): string[] =>
  nodes.flatMap((node) => {
    if (typeof node === "string") return [];
    if (node.tag === "output" && node.attrs.for === named) return [sourceText(node)];
    return authoredIn(node.children, named);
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
  // Whether the page's scripts have run.
  loaded: Schema.Boolean,
  aimed: Schema.NullOr(Configuration),
  // The values last sent, which each one changed since is shown beside.
  sent: Schema.NullOr(Configuration),
  settled: Schema.Boolean,
  focusedSample: Schema.Boolean,
  // Fields the form leaves out, which the author hears of.
  nameless: Schema.Array(Schema.String),
});
type ShowArgs = typeof ShowArgs.Type;

type Hearing = Readonly<{
  signal: AbortSignal;
  send: (message: Msg) => void;
  /** Hears that the user set a field, or pressed a preset, which a page's script may
   *  answer by clearing one. */
  typed: (control: FieldControl | null) => void;
  /** Reads the form, and tells the model what the user or a page script changed, the
   *  user being in the field named `set`. */
  look: (set?: string) => void;
  /** Whether the page's scripts have run. */
  loaded: () => boolean;
  /** Runs `work` once the page shows what the form holds, its scripts still loading or not. */
  shown: (work: () => void) => void;
  /** Puts the form's fields back to what they start on. */
  start: (names: readonly string[]) => void;
  instruction: () => string;
  /** Whether Leaf is sending a field's events itself. */
  telling: () => boolean;
  focusedSample: () => boolean;
}>;

// The user's edits and presses anywhere in the playground, its controls and preview.
const hearing = (
  host: HTMLElement,
  {
    signal,
    send,
    typed,
    look,
    loaded,
    shown,
    start,
    instruction,
    telling,
    focusedSample,
  }: Hearing,
) => {
  const ownForm = (event: Event) =>
    event.target instanceof window.HTMLFormElement && belongsTo(host, event.target)
      ? event.target
      : null;
  const ours = (event: Event) => {
    const { target } = event;
    return (
      event.composedPath().includes(host) ||
      (target instanceof Element &&
        isControl(target) &&
        !!target.form &&
        belongsTo(host, target.form))
    );
  };
  // Heard on the window, after the page's own handlers, which may set other fields and
  // send no event for them.
  for (const type of ["input", "change", "click"])
    window.addEventListener(
      type,
      (event) => {
        const { target } = event;
        if (telling() || !ours(event) || !(target instanceof Element)) return;
        const set = type === "input" && event.isTrusted && isControl(target);
        if (set) typed(target);
        // A press on a field sends its `input` once the browser has kept the change.
        if (type !== "click" || !isControl(target)) look(set ? target.name : undefined);
        if (type !== "input" && target !== host) send(Message.Ended());
      },
      { signal },
    );
  window.addEventListener(
    "input",
    (event) => {
      if (!event.bubbles && ours(event)) look();
    },
    { capture: true, signal },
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
      const standing = submitsOf(host).find((each) => each.getAttribute(STANDING));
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
      if (standing.form) formMembers.requestSubmit.call(standing.form, standing);
    },
    { signal },
  );
  // The second press of a double click or tap lands on what took the place of the thing
  // pressed, Undo for the button or the button for Undo, and WebKit counts the taps apart.
  // Two presses of a key are the same, where focus follows.
  let last = { at: -Infinity, sends: false, keyed: false };
  for (const type of ["mousedown", "click"])
    window.addEventListener(
      type,
      (event) => {
        const { target, timeStamp } = event;
        if (!(event instanceof MouseEvent) || !(target instanceof Element)) return;
        if (!ours(event)) return;
        if (target.closest(".lf-playground-preset")) {
          // The second click of a double click would take back what the first set.
          if (event.detail > 1) event.stopPropagation();
          else typed(null);
          return;
        }
        const soon = timeStamp - last.at < DOUBLE_MS;
        const sends = !!target.closest(`[${STANDING}]`);
        if (!sends && !target.closest(`[${PLACED}] button`)) {
          // Beside what took the place, it would select words and take the focus.
          if (soon && type === "mousedown" && event.detail > 1) event.preventDefault();
          return;
        }
        const keyed = !event.detail;
        if (soon && sends !== last.sends && keyed === last.keyed) {
          event.preventDefault();
          event.stopPropagation();
        } else if (type === "click") last = { at: timeStamp, sends, keyed };
      },
      { capture: true, signal },
    );
  // A key held down presses once.
  host.addEventListener(
    "keydown",
    (event) => {
      const { target } = event;
      if (
        event.repeat &&
        (event.key === "Enter" || event.key === " ") &&
        target instanceof Element &&
        target.closest(`[${STANDING}], [${PLACED}] button, .lf-playground-preset`)
      )
        event.preventDefault();
    },
    { signal },
  );
  host.addEventListener(
    "submit",
    (event) => {
      const form = ownForm(event);
      if (!form) return;
      const method = form.getAttribute("method") ?? "";
      const submitter = event.submitter as HTMLButtonElement | HTMLInputElement | null;
      const sender =
        submitter ?? submitsOf(host).find((each) => each.form === form && !each.name);
      const closes =
        (submitter?.getAttribute("formmethod") ?? method).toLowerCase() === "dialog";
      // A dialog's form closes it; any other would leave the page.
      if (!closes || method.toLowerCase() !== "dialog") event.preventDefault();
      if (closes || !sender || form !== submitOf(host)?.form) return;
      shown(() =>
        send(
          Message.Submitted({
            name: sender.name,
            value: sender.value,
            says: labelOn(sender),
            instruction: instruction(),
          }),
        ),
      );
    },
    { signal },
  );
  host.addEventListener(
    "reset",
    (event) => {
      const form = ownForm(event);
      // One that a script asks for as the page loads takes back nothing of the user's.
      if (!form || event.defaultPrevented || !loaded()) return;
      const names = namesIn(host, form);
      // The browser clears the form's controls once this event is over, those a
      // page script draws from a field among them.
      setTimeout(() => {
        start(names);
        send(Message.WasReset({ names }));
      });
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
        !previewLocation(host, focusedSample())
      )
        return;
      const selection = getSelection();
      const focusNode = selection?.focusNode;
      const focusEl =
        focusNode instanceof Element ? focusNode : (focusNode?.parentElement ?? null);
      if (selection && (!focusEl || !inPreview(host, focusEl)))
        selection.removeAllRanges();
      if (!target.closest('input[type="range"]')) event.preventDefault();
    },
    { signal },
  );
  return onPress((start) =>
    holdRangePreview(start, signal, host, focusedSample, () =>
      send(Message.RestoreSampleFocus()),
    ),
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

// The model in the authored form, its fields and output slots, and what the user or a page
// script does there.
const showing = (host: HTMLElement, args: ShowArgs, changes: Stream.Stream<ShowArgs>) =>
  Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: Parameters<typeof says>[0] = (atom) => registry.get(atom);
      const send = (message: Msg) => {
        Queue.offerUnsafe(queue, message);
      };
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
      // Words a new version writes in an output are the author's rather than a script's, so
      // Leaf says its own there again. A script may write the words Source already had.
      const forgetSaved = (next: readonly SourceNode[]) => {
        for (const { node } of slotsOf(host)) {
          const said = (under: readonly SourceNode[]) =>
            authoredIn(under, node.getAttribute("for")).includes(node.textContent);
          if (saidIn.get(node) !== null && said(next) && !said(latest.children))
            saidIn.delete(node);
        }
      };
      const say = (values: Configuration) => {
        for (const { node: slot, name } of slotsOf(host)) {
          if (!Object.hasOwn(values, name)) continue;
          // An <output> is a live region, and the control that changed it says its value.
          keeps(slot, "aria-live", "off");
          const said = slot.textContent;
          sayIn(slot, shown(values[name]));
          const sentence = slot.closest("lf-playground-output");
          if (sentence && said && said !== slot.textContent) showIn(sentence, slot);
          const was = latest.sent?.[name];
          const moved =
            !latest.settled && was !== undefined && !same(was, values[name]);
          keeps(slot, "data-lf-playground-was", moved ? shown(was) || "nothing" : null);
        }
      };

      // What the model and the page's scripts last knew each field to hold, and the
      // controls that held it. The form is otherwise the authority on its own values, so
      // Leaf sets a field only where the model has moved, or in a control drawn anew.
      const told = new Map<string, Json>();
      const known = new WeakMap<FieldControl, string>();
      const knew = ({ name, initial }: Field) =>
        told.has(name) ? told.get(name)! : initial;
      // The fields the user has set here, which a page's script may clear in answer to a
      // change from elsewhere.
      const typed = new Set<string>();
      let telling = false;
      // The fields as the model has them, or is about to.
      let { fields: reported } = args;

      // While the page's scripts still load, only the field the user is setting is theirs.
      // `ranScripts` reads the rest, which the scripts are filling.
      const look = (adopt = true, set?: string) => {
        if (telling || !latest.interactive) return;
        const form = readForm(host, reported);
        const moved = form.filter(
          ({ field, value }) =>
            adopt && (latest.loaded || field.name === set) && !same(knew(field), value),
        );
        const edits = Object.fromEntries(
          moved.map(({ field, value }) => [field.name, value]),
        );
        for (const { field, controls, value } of moved) {
          told.set(field.name, value);
          for (const control of controls) known.set(control, field.name);
        }
        if (moved.length) say({ ...latest.values, ...edits });
        const fields = form.map(({ field }) => field);
        const changed = !same(fields, reported);
        if (changed) reported = fields;
        if (moved.length || changed)
          send(Message.ReadForm({ fields: changed ? fields : null, edits }));
      };

      // The sends that wait for the page's scripts' values to show.
      const waiting: (() => void)[] = [];
      const syncDom = () => {
        const { fields, values, aimed, sent, settled, interactive } = latest;
        const controls = fieldControls(host);
        let news: { field: Field; from: Json; to: Json }[] = [];
        for (const field of fields) {
          const held = controls.get(field.name);
          // A field this revision adds has no value until the model has read it.
          if (!held || !Object.hasOwn(values, field.name)) continue;
          const value = values[field.name]!;
          const aim = aimed?.[field.name];
          const differs = aim !== undefined && !same(aim, value);
          const was = sent?.[field.name];
          const moved = field.sent && was !== undefined && !same(was, value);
          for (const control of held) {
            // What the preset under the pointer or the keys would change.
            control.toggleAttribute(
              "data-lf-playground-aimed",
              differs && turns(field, control, value, aim),
            );
            control.toggleAttribute("data-lf-playground-changed", moved && !settled);
          }
          const from = knew(field);
          const anew = held.some((control) => known.get(control) !== field.name);
          for (const control of held) known.set(control, field.name);
          const isNews = !same(from, value);
          // One a script draws as the page loads holds what the script gave it.
          const draws = anew && (latest.loaded || !same(value, field.initial));
          if ((isNews || draws) && !same(read(field.kind, held), value))
            write(field, held, value);
          told.set(field.name, value);
          if (isNews) news.push({ field, from, to: value });
        }
        if (!interactive)
          for (const form of formsOf(host))
            for (const control of listedIn(host, form))
              control.toggleAttribute("disabled", true);
        say(values);
        // A page's script answers these events, and a value it works out stands. A field it
        // only cleared, as one that follows another, is filled again.
        const heard = news.length > 0;
        const writing = document.activeElement;
        const caret =
          writing instanceof HTMLInputElement || writing instanceof HTMLTextAreaElement
            ? [writing.selectionStart, writing.selectionEnd]
            : [];
        telling = true;
        for (let pass = 0; news.length && pass < 2; pass++) {
          const now = fieldControls(host);
          const heldBy = ({ name }: Field) => now.get(name) ?? [];
          for (const { field, to } of news)
            if (!same(read(field.kind, heldBy(field)), to))
              write(field, heldBy(field), to);
          for (const { field, from, to } of news)
            for (const control of heldBy(field).filter((each) =>
              turns(field, each, from, to),
            ))
              for (const type of ["input", "change"])
                control.dispatchEvent(new Event(type, { bubbles: true }));
          const after = fieldControls(host);
          if (!pass)
            news.push(
              ...fields.flatMap((field) =>
                typed.has(field.name) && !news.some((each) => each.field === field)
                  ? [{ field, from: field.initial, to: told.get(field.name) ?? null }]
                  : [],
              ),
            );
          news = news.filter(({ field, to }) => {
            const value = read(field.kind, after.get(field.name) ?? []);
            return !same(value, to) && blank(value);
          });
        }
        telling = false;
        const [from, to] = caret;
        if (typeof from === "number" && typeof to === "number") {
          const field = writing as HTMLInputElement | HTMLTextAreaElement;
          if (field.selectionStart !== from || field.selectionEnd !== to)
            field.setSelectionRange(from, to);
        }
        look(heard);
        readPage();
        keepFocus();
        if (latest.loaded) for (const work of waiting.splice(0)) work();
      };
      // The page's scripts have run, or the user sends the form first: what they left in a
      // field, other than what Leaf or the user set, is what it starts on.
      const ranScripts = () => {
        if (latest.loaded) return syncDom();
        const form = readForm(host, reported);
        const left = form.filter(({ field, value }) => !same(knew(field), value));
        send(
          Message.RanScripts({
            fields: form.map(({ field }) => field),
            filled: Object.fromEntries(
              left.map(({ field: { name, initial }, value }) => [
                name,
                { from: initial, to: value },
              ]),
            ),
          }),
        );
      };
      // The note takes focus from the button it stands in for, rather than Undo, which a
      // second Enter would press. The button takes it back as the note or its Undo goes.
      let at: Element | null = null;
      let sender: HTMLElement | null = null;
      let wasPlaced = false;
      const keepFocus = () => {
        const note = host.querySelector<HTMLElement>(".lf-playground-note");
        const placed = !!note?.hasAttribute(PLACED);
        sender = submitsOf(host).find((each) => each.getAttribute(STANDING)) ?? sender;
        const on = document.activeElement;
        const rest = note?.querySelector<HTMLElement>(".lf-playground-rest");
        if (placed && rest && on === sender) focusDestination(rest, "return");
        else if (
          wasPlaced &&
          !placed &&
          sender &&
          (on?.matches(".lf-playground-rest") ||
            (on === document.body && at?.matches(".lf-playground-undo")))
        )
          focusDestination(sender, "return");
        wasPlaced = placed;
      };
      const follow = (now: Element | null, cause: string) => {
        if (cause !== "drop") at = now;
        else if (sender && at?.matches(".lf-playground-rest, .lf-playground-undo"))
          focusDestination(sender, "return");
      };
      // What the page shows of the words and the buttons, read again as either changes.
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
        send(
          Message.ReadPage({
            showsOutput: output?.checkVisibility() ?? false,
            noteWidth:
              host.querySelector<HTMLElement>(`.lf-playground-note[${PLACED}]`)
                ?.offsetWidth ?? 0,
            labels: submits.map(labelOn),
            shut: submits.map((button) => !enabled(button)),
            startsEmpty:
              readForm(host, reported).every(
                ({ field: { sent, initial } }) => !sent || blank(initial),
              ) &&
              !(submits[0]?.form ? elementsIn(submits[0].form) : []).some((each) =>
                each.matches(":required"),
              ),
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
              if (event.target !== host) syncDom();
            },
            { signal },
          );
          // And once the page's own scripts have run. Later the same event follows a
          // revision, over which no script runs.
          document.addEventListener(
            "lf-page-interface" satisfies keyof DocumentEventMap,
            () => queueMicrotask(() => signal.aborted || ranScripts()),
            { signal },
          );
          // A playground drawn since, as one a thread shows, has no script to wait for.
          void afterPresentation(() => signal.aborted || latest.loaded || ranScripts());
          const stopFollowing = onCurrentLocation(follow);
          const stop = args.interactive
            ? hearing(host, {
                signal,
                send,
                typed: (control) => (control ? typed.add(control.name) : typed.clear()),
                look: (set) => look(true, set),
                loaded: () => latest.loaded,
                shown(work) {
                  if (latest.loaded) {
                    look();
                    work();
                  } else {
                    waiting.push(work);
                    ranScripts();
                  }
                },
                start(names) {
                  for (const { field, controls, value } of readForm(host, reported))
                    if (names.includes(field.name) && !same(value, field.initial))
                      write(field, controls, field.initial);
                },
                telling: () => telling,
                focusedSample: () => latest.focusedSample,
                instruction: () => {
                  const output = outputElementOf(host);
                  return output ? says(get, output, { format: "lines" }).trim() : "";
                },
              })
            : () => {};
          return () => {
            controller.abort();
            stopFollowing();
            stop();
          };
        }),
        (release) => Effect.sync(release),
      );

      let said: string | null = null;
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.children !== latest.children || next.loaded !== latest.loaded)
            reported = next.fields;
          if (next.children !== latest.children) forgetSaved(next.children);
          // The page's scripts listen by now, so they hear all that the user has set.
          if (next.loaded !== latest.loaded) told.clear();
          latest = next;
          syncDom();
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
      const feet = () =>
        host.querySelectorAll<HTMLElement>(
          ":scope > form:first-of-type :is(footer, .lf-playground-sends)",
        );
      const measure = () => {
        const deck = controls();
        const height =
          deck &&
          getComputedStyle(deck).position === "sticky" &&
          getComputedStyle(deck).order === "0"
            ? Math.round(deck.getBoundingClientRect().height * 64) / 64
            : 0;
        const foot = [...feet()].find((node) => node.offsetHeight)?.offsetHeight ?? 0;
        Queue.offerUnsafe(queue, Message.MeasuredControls({ height, foot }));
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
        if (deck) for (const node of [deck, ...feet()]) observer.observe(node);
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
    const shown = showing(host, args, changes);
    if (!args.interactive) return shown;
    // The author reads a console warning as advice (`leaf page check`).
    if (args.nameless.length)
      console.warn(
        `<lf-playground${host.id ? ` id="${host.id}"` : ""}> doesn't send ${args.nameless.join(", ")}, which has no name. Give a field a name to send it, or form="" to leave it out of the form.`,
      );
    return host.hasAttribute("controls")
      ? Stream.merge(shown, measuring(host, changes))
      : shown;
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
    const initial: Model = {
      values: {},
      defaults: {},
      live: null,
      retained: {},
      keptKey: "",
      showsOutput: true,
      noteWidth: 0,
      labels: [],
      shut: [],
      startsEmpty: false,
      filled: null,
      arrived: keptUnsent(props.kept),
      controlsHeight: null,
      footHeight: 0,
      focusedSample: false,
      restoreSampleFocus: 0,
      aimed: null,
      replaced: null,
    };
    return restore(initial, props).next;
  },
  update: {
    ReadForm: ($, { fields, edits }) => {
      const { props } = $;
      const model = {
        ...$.model,
        live: fields ? { children: props.children ?? [], fields } : $.model.live,
        values: { ...fieldDefaults(fields ?? []), ...$.model.values },
        defaults: { ...$.model.defaults, ...fieldDefaults(fields ?? []) },
      };
      if (!Object.keys(edits).length) return $.set(model);
      const next = edited(props, model, edits);
      return $.set(next).run(
        ...(hasUnsent(next) ? [Pause.make()] : []),
        ...keepUnsent(props, next),
      );
    },
    RanScripts: ($, { fields, filled }) => {
      const { props } = $;
      const model = {
        ...$.model,
        filled,
        live: { children: props.children ?? [], fields },
      };
      // One the user has gone on from since is no longer what they set.
      const arrived = Object.keys(model.arrived).filter((name) =>
        same(model.values[name], model.arrived[name]),
      );
      const unsent = {
        ...picked(model.arrived, arrived),
        ...unrecorded(props, $.model),
      };
      const { next } = restore(
        { ...model, defaults: fieldDefaults(fieldsOf(props, model)), keptKey: "" },
        { ...props, kept: { unsent } },
      );
      const keptKey = configurationJSON(keptUnsent(props.kept));
      return $.set({ ...next, keptKey }).run(...keepUnsent(props, next));
    },
    Ended: ($) => {
      if (!hasUnsent($.model)) return $;
      const { retained, commands } = commit($.props, $.model);
      return $.evolve({ retained }).run(...commands);
    },
    ReadTune: ($) => {
      const { next, adopted } = restore($.model, $.props);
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
      const { props, model } = $;
      const last = justReplaced(model);
      const before = last?.says === UNDO_PRESET ? last.had : {};
      const held = picked(model.values, Object.keys(settings));
      const again = same(held, settings);
      const set = edited(props, model, again ? before : settings);
      const next = again
        ? set
        : { ...set, replaced: replacing(UNDO_PRESET, set, { ...held, ...before }) };
      return $.set(next).run(...keepUnsent(props, next));
    },
    AimedPreset: ($, { settings }) => $.evolve({ aimed: settings }),
    WasReset: ($, { names }) => {
      const held = picked($.model.values, names);
      const start = picked($.model.defaults, names);
      const reset = edited($.props, $.model, start);
      // What the record holds goes too, so a field the author now writes the same
      // follows them again.
      const theirs = { ...tuneValues($.props.state), ...$.model.retained };
      const next = {
        ...reset,
        retained: Object.fromEntries(
          Object.entries(reset.retained).filter(([name]) =>
            Object.hasOwn(theirs, name),
          ),
        ),
      };
      const { retained, commands } = commit($.props, next);
      const replaced = replacing(UNDO_RESET, next, held);
      return $.set({ ...next, retained, replaced }).run(...commands);
    },
    WentBack: ($, { names }) => {
      const back = wayBack($.props, $.model, names);
      if (!back) return $;
      const next = edited($.props, $.model, back.to);
      const { retained, commands } = commit($.props, next);
      return $.set({ ...next, retained }).run(...commands);
    },
    Submitted: ($, { name, value, says, instruction }) => {
      const { props, model } = $;
      if (!verbOf(props.state, "choose")?.available) return $;
      const answer = Object.fromEntries(name ? [[name, value]] : []);
      const standing = standingChoice(props, model);
      if (standing?.chosen && same(answer, standing.answer)) return $;
      const values = sending(props, model);
      const { retained, commands } = commit(props, model);
      return $.evolve({ retained, replaced: null }).run(
        ...commands,
        RecordAction.make({
          verb: "choose",
          detail: {
            values: { ...values, ...answer },
            changed: Object.keys(differing(values, model.defaults)),
            ...(name && { says: Object.fromEntries([[name, says]]) }),
            ...(instruction && { instruction }),
          },
          says: name ? `Chose “${says}”` : `Sent ${named(props)}`,
        }).pipe(Command.asNoop),
      );
    },
    PressedSubmit: ($, { button }) => $.run(ActOnForm.make({ button })),
    PressedUndo: ($) => $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop)),
    PressedReset: ($) => $.run(ActOnForm.make({ button: null })),
    CollectedSampleFocus: ($, { reports }) =>
      $.evolve({ focusedSample: reports.some((report) => report.focusedSample) }),
    RestoreSampleFocus: ($) =>
      $.evolve({ restoreSampleFocus: $.model.restoreSampleFocus + 1 }),
    ReadPage: ($, { showsOutput, noteWidth, labels, shut, startsEmpty }) => {
      const { model } = $;
      return showsOutput === model.showsOutput &&
        noteWidth === model.noteWidth &&
        startsEmpty === model.startsEmpty &&
        same([labels, shut], [model.labels, model.shut])
        ? $
        : $.evolve({ showsOutput, noteWidth, labels, shut, startsEmpty });
    },
    MeasuredControls: ($, { height, foot }) =>
      $.model.controlsHeight === height && $.model.footHeight === foot
        ? $
        : $.evolve({ controlsHeight: height, footHeight: foot }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make(
      "PlaygroundTune",
      [
        configurationJSON(fieldsOf(props, model)),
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
    const { submits, resets, presets, output } = forms;
    const fields = fieldsOf(props, model);
    const children = props.children ?? [];
    const choose = verbOf(props.state, "choose");
    const standing = interactive ? standingChoice(props, model) : null;
    const chosen = standing?.chosen ?? false;
    const stands = chosen
      ? `✓ Sent to ${agent}`
      : settled(props)
        ? null
        : standing
          ? `Changed since you sent it to ${agent}`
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
              ? model.startsEmpty
              : !fields.some(({ sent }) => sent);
            const shut = model.shut[button] ?? false;
            const digit = button < 9 ? [String(button + 1)] : [];
            return {
              id: button ? `playground.choose-${button + 1}` : "playground.choose",
              ...(offered && !shut
                ? { contextKeys: digit, decision: true, commits: !answers }
                : { keys: digit }),
              title: labelOf(node),
              chosen: standsOn(node) !== null,
              when: ready && !shut,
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
      if (!CSS_NAME.test(field.name)) continue;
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
      loaded: model.filled !== null,
      aimed: model.aimed,
      sent: standing?.values ?? null,
      settled: settled(props),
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
    if (interactive && first && output && stands)
      marks.set(output, {
        "data-lf-playground-lead": chosen ? stands : `${stands}:`,
      });
    // The footer of Leaf's layout holds the line's room from the start, since its buttons
    // stand on it. Every node there stands in a box of Leaf's, so none has a box beside it
    // that the page's own `:first-child` would count.
    const boxed = laidOut && forms.finish?.tag === "footer";
    const placed = chosen && !!standing?.button && !answer;
    // What takes the button's focus as it takes its place: in the row, Undo's own box, since
    // the words stand on the line under it.
    const rest = {
      class: placed ? "lf-playground-rest" : "",
      attrs: placed
        ? { tabindex: "-1", role: "group" as const, "aria-label": `✓ Sent to ${agent}` }
        : {},
    };
    const undo =
      undoable &&
      actionPress(
        h,
        "inline",
        "lf-playground-undo",
        undefined,
        { key: "undo" },
        (press) => press.on("click", Message.PressedUndo()).children("Undo"),
      );
    const line =
      interactive && first && (note || boxed)
        ? h.span
            .class("lf-playground-note")
            .attrs({
              "data-lf-gen": "1",
              "data-lf-playground-note":
                note === null
                  ? "none"
                  : saidAbove
                    ? "said"
                    : refused && !chosen
                      ? "refused"
                      : "",
              [PLACED]: placed ? "" : undefined,
            })
            .children(
              h.span
                .class(["lf-chrome", !boxed && rest.class].filter(Boolean).join(" "))
                .attrs(boxed ? {} : rest.attrs)
                .children(
                  h.span.children(note ?? stands),
                  boxed && placed
                    ? h.span.class(rest.class).attrs(rest.attrs).children(undo)
                    : undo,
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
        const inRow = (index: number) =>
          [...submits, ...resets.keys()].some((node) => node === nodes[index]);
        const at = nodes.findIndex((_, index) => inRow(index));
        return [
          box("lf-playground-part", drawn.slice(0, Math.max(at, 0))),
          box("lf-playground-sends", [
            ...drawn.filter((_, index) => inRow(index)),
            line,
          ]),
          box(
            "lf-playground-part",
            drawn.filter((_, index) => index > at && !inRow(index)),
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
            "--lf-playground-foot-height": `${model.footHeight}px`,
          }),
          ...(standing && {
            "--lf-playground-note-width": `${model.noteWidth}px`,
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
                            refused && !chosen ? "refused" : (standsOn(node) ?? ""),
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
