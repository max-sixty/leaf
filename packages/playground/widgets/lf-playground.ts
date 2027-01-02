/* lf-playground: a page's own `<form>`, whose values drive a preview and can be sent. The
 * registry says what an author writes in one.
 *
 * The form is the one holder of its values. `Form`, the Mount on `<lf-playground>`, reads
 * them after each of the user's acts and writes them only where the Model moved: on a
 * preset, an undo, a reload or another tab. It then sends the control's `input` and
 * `change`, so a page script listening to its form follows. The Model holds one thing of
 * its own, `mine`: the settings that are the user's rather than the page's, each with
 * whether a script set it in answer to them (`scripted`) or they did by hand. A script has
 * the last word on the first kind, and none on the second until the user acts again. They
 * are kept for the tab until the log holds them.
 *
 * A radio button's label and a preset hold the properties of what they set, and of what
 * the page starts on for every other field, so that a style query, which takes the nearest
 * value, draws in each the change it makes. Only the preview follows what is picked: a
 * drawing that did would change size, and move the options beside it. */
import {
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
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  AgentName,
  Announce,
  Focus,
  type WidgetComponent,
  type RenderedRow,
  renderHost,
  renderSource,
  Kept,
  Leaf,
  scrollIntoView,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  widgetContract,
  withKeys,
  afterPresentation,
  alreadyShown,
  authoredPage,
  declare,
  drawnFrom,
  heldSecret,
  motion,
  onPress,
  reveal,
  passageText as wordsOf,
} from "/runtime/leaf.js";
import type { LfPlayground } from "../registry.js";
import { buttonView, buttonFace, type PressButton } from "/runtime/lib/controls.js";
import { contents, listenEvents, registered } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import {
  cancelRender,
  nextFrame,
  nextRender,
  sizeObserver,
} from "/runtime/lib/frame-pass.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { answerDigits } from "/runtime/lib/keys.js";
import { actionSymbol, symbolSvg } from "/runtime/lib/symbols.js";
import { renderInline } from "/runtime/lib/inline.js";
import { declaresCustomProperty } from "/runtime/lib/css-property.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { setAttrIfChanged, setTextIfChanged } from "/runtime/lib/dom-diff.js";
import {
  nextTurn,
  ofTooltip,
  placedTip,
  OpenTooltips,
  tooltip,
} from "/runtime/lib/tooltip.js";
import { layoutChanged, tellSet } from "/runtime/lib/widget-events.js";
import {
  SampleFocusReport,
  SampleHostShare,
  SampleHostState,
} from "/widgets/lf-sample.js";
import { followChanges } from "./follow.js";
import {
  type Appearance,
  type Look,
  changesBetween,
  lookAt,
  matchPage,
  openPages,
  picturable,
  show,
} from "./pictures.js";

type Json = Schema.Json;
// The class of the ⓘ Leaf draws after each option of a setting that draws nothing itself.
const INFO = "lf-playground-info";
const Values = Schema.Record(Schema.String, Schema.Json);
type Values = typeof Values.Type;
/** What the user set, by field: `scripted` where a script worked the value out from the
 *  rest, rather than the user setting it by hand. */
const Settings = Schema.Record(
  Schema.String,
  Schema.Struct({ value: Schema.Json, scripted: Schema.Boolean }),
);
type Settings = typeof Settings.Type;

// How long the user types nothing before their words are recorded, and a script sets
// nothing where no act of theirs is under way.
const PAUSE_MS = 1000;
const SUBMIT_ATTR = "data-lf-playground-submit";
// On the copy that draws a slider on its way.
const SLIDES = "data-lf-playground-slides";
// The user's acts, in which a page may set a field. A script may still be answering one of
// `ASKS` once it is over, where typing and scrolling ask nothing of it.
const ASKS = [
  "pointerup",
  "mouseup",
  "dragstart",
  "drop",
  "dragend",
  "click",
  "change",
];
const ACTS = [
  ...["pointerdown", "pointercancel", "touchend", "keydown", "keyup", "input"],
  ...ASKS,
];

const isRecord = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const same = Schema.toEquivalence(Schema.UndefinedOr(Schema.Json));
const holdsOption = (held: Json | undefined, value: string) =>
  held === true || (Array.isArray(held) ? held.includes(value) : held === value);

const words = (value: Json | undefined, between = " ") =>
  value === null || value === undefined
    ? ""
    : Array.isArray(value)
      ? value.join(between)
      : String(value);

const only = (
  settings: Settings,
  keep: (name: string, setting: Settings[string]) => boolean,
): Settings =>
  Object.fromEntries(
    Object.entries(settings).filter(([name, setting]) => keep(name, setting)),
  );

const settingsWith = (values: Values, scripted: readonly string[] = []): Settings =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      { value, scripted: scripted.includes(name) },
    ]),
  );
const valuesIn = (settings: Settings): Values =>
  Object.fromEntries(
    Object.entries(settings).map(([name, { value }]) => [name, value]),
  );
const scriptedIn = (settings: Settings) =>
  Object.keys(only(settings, (_, { scripted }) => scripted));

// ---------- the form ----------

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
// A control may belong to a picture's page, whose classes aren't this page's.
const isSelect = (control: Control | undefined): control is HTMLSelectElement =>
  control?.localName === "select";

const Field = Schema.Struct({
  name: Schema.String,
  /** The page's own words for it, or null for a hidden field: its setting's name, with a
   *  `SLOT` where its value stands among them, and the words of each option. One with no
   *  name on the page goes by the name it is sent under. */
  says: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      options: Schema.Record(Schema.String, Schema.String),
    }),
  ),
  kind: Schema.Literals(["one", "box", "boxes", "number", "texts", "text", "value"]),
  value: Schema.Json,
  options: Schema.Array(Schema.String),
  /** What the page gave it: its markup, or a script as the page loaded. */
  start: Schema.Json,
  /** Whether a script sets it in answer to the others, so that the value it starts on is
   *  the user's too once they give it back by hand. */
  answers: Schema.Boolean,
  form: Schema.Number,
  sent: Schema.Boolean,
  disabled: Schema.Boolean,
});
type Field = typeof Field.Type;

const kindOf = ([first, ...others]: readonly Control[]): Field["kind"] => {
  if (isSelect(first))
    return first.multiple ? "boxes" : others.length ? "texts" : "one";
  if (first?.type === "radio") return "one";
  // A box with a `value` is one of a list, though its author has taken the others away.
  if (first?.type === "checkbox")
    return others.length || first.hasAttribute("value") ? "boxes" : "box";
  if (others.length) return "texts";
  if (first?.type === "number" || first?.type === "range") return "number";
  // A color or a date is one value; words are quoted for CSS.
  return /^(textarea|text|search|url|email|tel)$/.test(first?.type ?? "")
    ? "text"
    : "value";
};

/** Whether an option holds its value when selected: one that can be picked in its own
 *  right, or an empty one, as a disabled “Choose…” is. Chromium matches `:disabled` on
 *  every option of a disabled select, whose value stands all the same. */
const offered = (option: HTMLOptionElement) =>
  !option.value || (!option.disabled && !option.closest("optgroup")?.disabled);

const chosenIn = (controls: readonly Control[]) =>
  controls.flatMap((control) =>
    isSelect(control)
      ? [...control.options]
          .filter((option) => option.selected && offered(option))
          .map((option) => option.value)
      : "checked" in control && control.checked
        ? [control.value]
        : [],
  );

const enabled = (control: Control) => !control.matches(":disabled");

const optionsIn = (controls: readonly Control[]) =>
  !/^(one|boxes)$/.test(kindOf(controls))
    ? []
    : controls.flatMap((control) =>
        isSelect(control)
          ? [...control.options].map((option) => option.value)
          : [control.value],
      );

/** What a field's controls hold, typed, as the browser would send them: a disabled one
 *  holds nothing unless all are. */
function read(all: readonly Control[]): Json {
  const live = all.filter(enabled);
  const controls = live.length ? live : all;
  const [first] = controls;
  switch (kindOf(all)) {
    case "one":
      return chosenIn(controls)[0] ?? null;
    case "box":
      return (first as HTMLInputElement).checked;
    case "boxes":
      return chosenIn(controls);
    case "number": {
      const { valueAsNumber } = first as HTMLInputElement;
      return Number.isFinite(valueAsNumber) ? valueAsNumber : null;
    }
    case "texts":
      return controls.map((control) => control.value);
    default:
      return first?.value ?? "";
  }
}

const write = (controls: readonly Control[], value: Json) =>
  controls.filter((control, at) => {
    const own = Array.isArray(value) ? value[at] : value;
    const on = (option: string) => holdsOption(value, option);
    if (isSelect(control)) {
      const options = [...control.options];
      if (!control.multiple) {
        if ((chosenIn([control])[0] ?? null) === own) return false;
        control.selectedIndex = options.findIndex((option) => option.value === own);
        return true;
      }
      const moved = options.filter((option) => option.selected !== on(option.value));
      for (const option of moved) option.selected = on(option.value);
      return moved.length > 0;
    }
    if (control.type === "radio" || control.type === "checkbox") {
      const box = control as HTMLInputElement;
      const checked = on(box.value);
      if (box.checked === checked) return false;
      box.checked = checked;
      // Of a radio group, the one picked speaks, or the one that was when none is.
      return checked || box.type === "checkbox" || value === null;
    }
    const was = control.value;
    const next = words(own);
    if (was === next) return false;
    control.value = next;
    return control.value !== was;
  });

/** The longest numbers a slider can take, one to a line: its ends, with the decimals of a
 *  step. */
const longestIn = ({ min, max, step }: HTMLInputElement) => {
  const decimals = Math.max(...[min, step].map((n) => n.split(".")[1]?.length ?? 0));
  return [min || 0, max || 100].map((end) => Number(end).toFixed(decimals)).join("\n");
};

const withOptions = (control: Control) => [
  control,
  ...control.querySelectorAll<HTMLOptionElement | HTMLOptGroupElement>(
    "option, optgroup",
  ),
];

const copies = (controls: readonly Control[]) => {
  const form = document.createElement("form");
  const own = controls.map((control) => control.cloneNode(true) as Control);
  own.forEach((copy, at) => {
    // One that names its form would not join this one.
    copy.removeAttribute("form");
    // A script disables a control or an option as the user goes, which says nothing of what
    // it starts on.
    const live = withOptions(controls[at]!);
    withOptions(copy).forEach((part, nth) => {
      const source = drawnFrom(live[nth]!);
      if (source) part.disabled = "disabled" in source.attrs;
    });
  });
  form.append(...own);
  // A field may be named as one of its form's own members, which it then hides.
  window.HTMLFormElement.prototype.reset.call(form);
  return own;
};

/** What the author's markup starts a field on. A hidden input's attribute follows its
 *  value, so the Source says what the author wrote. */
const authored = (controls: readonly Control[]): Json => {
  const [first] = controls;
  return first?.type === "hidden"
    ? (drawnFrom(first)?.attrs.value ?? "")
    : read(copies(controls));
};

const settingsOf = (
  query: string,
  fields: readonly Pick<Field, "name" | "kind" | "options">[],
): Values => {
  const data = new URLSearchParams(query);
  return Object.fromEntries(
    fields.flatMap(({ name, kind, options }): [string, Json][] => {
      const given = data.getAll(name);
      if (!given.length) return [];
      if (kind === "boxes")
        return [[name, options.filter((each) => given.includes(each))]];
      if (kind === "texts") return [[name, given]];
      // Any other word stays one, which the check refuses.
      if (kind === "box" && /^(true|false)$/.test(given[0]!))
        return [[name, given[0] === "true"]];
      if (kind === "number") return [[name, given[0] ? Number(given[0]) : null]];
      // None picked, where no option is empty.
      if (kind === "one" && !given[0] && !options.includes("")) return [[name, null]];
      return [[name, given[0]!]];
    }),
  );
};

/** The form data that `settingsOf` reads as `values`. */
const queryOf = (values: Values) => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values))
    for (const each of Array.isArray(value) && value.length ? value : [words(value)])
      query.append(name, String(each));
  return query.toString();
};

const NEVER = new Set(["button", "submit", "reset", "image", "file"]);

const kept = (control: Control) =>
  !NEVER.has(control.type) &&
  !NEVER.has(drawnFrom(control)?.attrs.type ?? "") &&
  !heldSecret(control);

const within = (host: Element, member: Element) =>
  member.parentElement?.closest("lf-playground, [data-lf-readonly]") === host;

const ownIn = <E extends Element>(host: Element, selector: string) =>
  [...host.querySelectorAll<E>(selector)].filter((each) => within(host, each));

const sentForm = (host: Element) =>
  ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`)[0]?.form ?? null;

/** The field an `<output for>` names, by its name or id. */
const shownBy = (host: Element, slot: Element) => {
  const key = (slot.getAttribute("for") ?? "").trim();
  return host.querySelector(`[id="${CSS.escape(key)}"]`)?.getAttribute("name") ?? key;
};

/** The form's own controls, wherever they stand on the page. A field may be named as one of
 *  its form's own members, which it then hides. */
const elementsOf = (form: HTMLFormElement) =>
  [
    ...(Reflect.get(
      window.HTMLFormElement.prototype,
      "elements",
      form,
    ) as HTMLFormControlsCollection),
  ].filter((each): each is Control => each.matches("input, select, textarea"));

const SLOT = "\0";
/** What an element says, less what explains or draws it. */
const ownWords = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  for (const part of copy.querySelectorAll(
    "small, svg, canvas, select, textarea, [aria-hidden=true]",
  ))
    part.remove();
  for (const output of copy.querySelectorAll("output")) output.replaceWith(SLOT);
  return copy.textContent.replace(/\s+/g, " ").trim();
};
/** What the author named a control or a group of them, as a screen reader finds it. */
const nameOn = (element: Element) => {
  const by = element.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
  const source = drawnFrom(element);
  const label = source ? source.attrs["aria-label"] : element.ariaLabel;
  const named = by.length
    ? by.flatMap((id) => document.getElementById(id) ?? [])
    : ((element as Control).labels ?? element.querySelectorAll(":scope > legend"));
  return (!by.length && label) || [...named].map(ownWords).join(" ");
};
const saysOf = (controls: readonly Control[]): Field["says"] => {
  const [first] = controls as [Control];
  if (first.type === "hidden") return null;
  const picks = /^(radio|checkbox)$/.test(first.type);
  const group = picks && first.closest("fieldset, [role=group], [role=radiogroup]");
  const heading = group ? nameOn(group) : "";
  const box = kindOf(controls) === "box";
  const name = picks && !(box && !heading) ? heading : nameOn(first);
  const options = box
    ? heading
      ? { true: nameOn(first), false: "" }
      : { true: "on", false: "off" }
    : Object.fromEntries(
        controls.flatMap((control) =>
          isSelect(control)
            ? [...control.options].map(({ value, text }) => [value, text])
            : picks
              ? [[control.value, nameOn(control) || control.value]]
              : [],
        ),
      );
  return { name: name.replace(/:$/, "") || (picks ? "" : first.name), options };
};

const fieldsIn = (host: Element) => {
  const sent = sentForm(host);
  const controls = ownIn<HTMLFormElement>(host, "form").flatMap((form) =>
    elementsOf(form).filter((control) => control.name && kept(control)),
  );
  const mine = new Set(
    controls.flatMap(({ form, name }) => (form === sent ? [name] : [])),
  );
  return Map.groupBy(
    controls.filter(({ form, name }) => form === sent || !mine.has(name)),
    ({ name }) => name,
  );
};

const FormArgs = Schema.Struct({
  interactive: Schema.Boolean,
  /** The author's nodes, so a revision is read and filled again. */
  children: Schema.Any,
  mine: Settings,
  /** Whether `mine` is as a press of the user's left it, rather than the log. */
  acted: Schema.Boolean,
  seen: Schema.Number,
  sampleFocused: Schema.Boolean,
  /** What each option that may take an ⓘ sets, as form data. */
  options: Schema.Array(Schema.String),
  /** The one whose ⓘ the user aims at. */
  pointed: Schema.NullOr(Schema.String),
  aimed: Values,
});
type FormArgs = typeof FormArgs.Type;

/* Reads the form for the Model, and shows the Model in it. Each reading has a number, and
 * the Model's values are written only once it has taken in the last one, so a slow answer
 * never overwrites what the user has gone on to set. */
const reading = (
  host: HTMLElement,
  first: FormArgs,
  changes: Stream.Stream<FormArgs>,
) =>
  Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: Parameters<typeof wordsOf>[0] = (atom) => registry.get(atom);
      const send = (message: Msg) => {
        Queue.offerUnsafe(queue, message);
      };
      let args: FormArgs = first;
      let count = 0;
      let loaded = false;
      let telling = false;
      let last: Values = {};
      let onceUnaimed: (() => void) | null = null;
      const forms = () => ownIn<HTMLFormElement>(host, "form");
      const values = () =>
        Object.fromEntries([...fieldsIn(host)].map(([name, all]) => [name, read(all)]));

      // What each field starts on, beside what its markup said then: a new version that
      // says otherwise starts it again.
      const starts = new Map<string, { markup: Json; start: Json }>();
      const startOf = (name: string, all: readonly Control[]) => {
        const markup = authored(all);
        const known = starts.get(name);
        if (known && same(known.markup, markup)) return known.start;
        starts.set(name, { markup, start: markup });
        return markup;
      };

      const lfFields = () =>
        new Map(
          [...fieldsIn(host)].map(([name, controls]) => [
            name,
            { controls, start: startOf(name, controls) },
          ]),
        );
      yield* Effect.acquireRelease(
        Effect.sync(() => declare(host, { lfFields })),
        (withdraw) => Effect.sync(withdraw),
      );

      const answers = new Set<string>();
      const answered = (before: Values, hand: string | null = null) => {
        for (const [name, value] of Object.entries(values()))
          if (name !== hand && !same(value, before[name])) answers.add(name);
      };

      // `<output for>` shows its field, by name or id, until a page script writes there. A
      // slider's number holds the room of its longest, or the words round it would grow and
      // shrink as the user drags, and could move the slider from under the pointer. In an
      // `<output name>` it is part of a sentence, which would show the room as a gap.
      const said = new WeakMap<Element, { text: string; over: string } | null>();
      const say = () => {
        const fields = fieldsIn(host);
        const shows = { ...last, ...args.aimed };
        for (const slot of ownIn<HTMLOutputElement>(host, "output[for]")) {
          const name = shownBy(host, slot);
          const source = drawnFrom(slot);
          const over = source ? sourceText(source) : "";
          const own = said.get(slot);
          // Words a new version writes over Leaf's are no script's.
          const theirs =
            own === null || (own?.over === over && slot.textContent !== own.text);
          const control = fields.get(name)?.[0];
          const slides =
            !theirs &&
            control?.type === "range" &&
            !slot.parentElement!.closest("output");
          setAttrIfChanged(
            slot,
            "data-lf-room",
            slides ? longestIn(control as HTMLInputElement) : null,
          );
          const value = shows[name];
          setAttrIfChanged(
            slot,
            "data-lf-playground-would",
            same(value, last[name]) ? null : "on",
          );
          if (theirs) said.set(slot, null);
          if (value === undefined || theirs) continue;
          const text =
            typeof value === "boolean" ? (value ? "on" : "off") : words(value, ", ");
          said.set(slot, { text, over });
          // The control that changed it already says its value to a listener.
          setAttrIfChanged(slot, "aria-live", "off");
          setTextIfChanged(slot, text);
        }
      };

      // One act of the user's, which Undo takes back whole, with what a script goes on to
      // draw from it: from the press, key or drag that begins it (`held`) until that one's
      // own release, and a whole frame then in which nothing set a field. The next act ends
      // it too, as the first key of Undo's chord does. Words are typed in no act, and wait
      // for a pause instead (`Pause`).
      let acted = false;
      let held: Event | null = null;
      let frame = 0;
      // Whether anything has been set since the last was recorded. The model knows too, but
      // asking it at the end of each act on the page would cost every playground a message.
      let owed = false;
      const record = () => {
        cancelRender(frame);
        acted = false;
        held = null;
        if (owed) send(Message.Paused());
        owed = false;
      };
      const begin = (start: Event) => {
        record();
        acted = true;
        held = start;
      };
      const release = (seen: number | null = null) => {
        held = null;
        cancelRender(frame);
        frame = nextFrame(() => (seen === count ? record() : release(count)));
      };
      // An up or down arrow in an input steps its number or date.
      const writes = ({ key, target }: KeyboardEvent) =>
        (target as Element).matches(":read-write") &&
        !(/^Arrow(Up|Down)$/.test(key) && (target as Element).matches("input"));
      const follow = (event: Event, asks: boolean) => {
        if (event instanceof KeyboardEvent) {
          if (event.type === "keyup") {
            if (held instanceof KeyboardEvent && held.code === event.code) release();
          } else if (writes(event)) {
            if (acted) record();
          } else if (!event.repeat) {
            begin(event);
            // macOS sends no `keyup` for a key let go while ⌘ is down.
            if (event.metaKey) release();
          }
        } else if (event.type === "dragstart") held = event;
        // A press is released in `onPress`, unless it became a drag of the browser's.
        else if (asks && (!held || held.type === "dragstart")) {
          acted = true;
          release();
        }
      };

      const report = (by: "user" | "script" | "page", hand: string | null = null) => {
        const sent = sentForm(host);
        const all = forms();
        const fields = [...fieldsIn(host)].map(([name, controls]): Field => ({
          name,
          says: saysOf(controls),
          kind: kindOf(controls),
          options: optionsIn(controls),
          value: read(controls),
          start: startOf(name, controls),
          answers: answers.has(name),
          form: all.indexOf(controls[0]!.form!),
          sent: controls[0]!.form === sent,
          disabled: !controls.some(enabled),
        }));
        const now = valuesOf(fields);
        if (loaded && !same(now, last)) recheck();
        last = now;
        // What the user sets before the page's scripts have run is read as the page's.
        owed ||= by !== "script";
        say();

        send(
          Message.Read({
            fields,
            seen: ++count,
            by,
            acting: acted,
            over: args.mine,
            hand,
            needs: Boolean(sent && elementsOf(sent).some((each) => each.required)),
            buttons: ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`).map((each) => ({
              says: labelOn(each),
              value: each.value,
              shut: each.disabled,
            })),
          }),
        );
        layoutChanged(host);
      };

      const fill = (only?: string) =>
        [...fieldsIn(host)].flatMap(([name, all]) => {
          if (only !== undefined && name !== only) return [];
          const start = startOf(name, all);
          const setting = args.mine[name];
          const had = read(all);
          // Until the page's scripts have run, the rest is theirs to fill, except where
          // it still holds what Leaf last filled in for the user.
          if (!setting && !loaded && !same(had, shown[name]?.value)) return [];
          const want = setting ? setting.value : start;
          const moved = write(all, want);
          // A list holds the options it still has, and a slider goes to the nearest value
          // it still reaches, as the browser puts it. An option gone from the rest leaves
          // what the page starts on, or what a script put there.
          const held = read(all);
          return same(held, want) ||
            (Array.isArray(held) && held.length) ||
            (kindOf(all) === "number" && typeof want === "number")
            ? moved
            : write(all, only === undefined ? start : had);
        });
      // Have the page's scripts hear what moved, as they would a user's own change: of radio
      // buttons, the one picked, or one that lost its pick where nothing else moved.
      const tell = (moved: readonly Control[]) => {
        if (!moved.length) return;
        const before = values();
        telling = true;
        hear(moved);
        telling = false;
        answered(before);
      };
      // Draws each slider that a preset or Reset moved on its way from where its thumb
      // was, so the user sees which settings changed. The slider holds its value already,
      // and only the browser can move its thumb, so a copy stands over it and takes the
      // values between. A slider set again on the way, by a drag or a script, shows at
      // once. Experimental: change this freely, or take it out. Without it each thumb is
      // at its new place at once.
      let slides = 0;
      const slide = () => {
        for (const [name, all] of fieldsIn(host))
          all.filter(enabled).forEach((slider, at) => {
            if (slider.type !== "range") return;
            const was = last[name];
            const had = Number(Array.isArray(was) ? was[at] : was);
            const to = Number(slider.value);
            if (had === to || Number.isNaN(had)) return;
            const played = motion(
              slider,
              { opacity: [0, 0] },
              motionTime("--lf-motion-fold"),
            );
            if (!played) return;
            const over = slider.nextElementSibling;
            const from = over?.matches(`[${SLIDES}]`)
              ? Number((over as HTMLInputElement).value)
              : had;
            const copy = slider.cloneNode() as HTMLInputElement;
            copy.removeAttribute("id");
            copy.removeAttribute("name");
            // No form's, and no act's.
            copy.setAttribute("form", "");
            copy.setAttribute(SLIDES, "");
            copy.inert = true;
            copy.step = "any";
            const anchor = `--lf-playground-slider-${++slides}`;
            // Beside the names the page and Leaf give it, which keep what stands by them.
            const names = getComputedStyle(slider).getPropertyValue("anchor-name");
            slider.style.setProperty(
              "anchor-name",
              names && names !== "none" ? `${names}, ${anchor}` : anchor,
            );
            copy.style.setProperty("position-anchor", anchor);
            const draw = () => {
              if (Number(slider.value) !== to) played.cancel();
              if (!copy.isConnected) return;
              const { progress } = played.effect!.getComputedTiming();
              copy.value = String(from + (to - from) * (progress ?? 1));
              nextFrame(draw);
            };
            const end = () => {
              copy.remove();
              const left = slider.style.getPropertyValue("anchor-name").split(", ");
              slider.style.setProperty(
                "anchor-name",
                left.filter((name) => name !== anchor).join(", "),
              );
            };
            slider.after(copy);
            draw();
            played.finished.then(end, end);
          });
      };
      // Whether a script's late writes answer what Leaf filled in, as the user has done
      // nothing since that could have asked for them (`ACTS`).
      let answering = false;
      /** Put back what the user set by hand where a script has written over it, but for
       *  `but`: each in turn, as one may bring the next its options. */
      const giveBack = (but = "") => {
        for (const [name, { scripted }] of Object.entries(args.mine))
          if (!scripted && name !== but) tell(fill(name));
      };
      const replayed = () => {
        giveBack();
        answering = true;
      };

      // Two copies of the page, one as it stands and one to set each option in. They open
      // once, as a page may take seconds to start, and wait hidden, where the browser
      // draws nothing for them, until the user is on an ⓘ or the settings change.
      let open: Promise<HTMLElement[]> | null = null;
      // Work on them has a number, and stops once any later work begins.
      let turn = 0;
      const start = () => {
        clearTimeout(due);
        now = null;
        return ++turn;
      };
      let due = 0;
      // How the preview stands, for one piece of work.
      let now: Look | null = null;
      // Whether the options are yet to be tried against the page as it stands.
      let untried = true;
      const frames = () => [
        ...host.querySelectorAll<HTMLElement>(".lf-playground-picture"),
      ];
      const hide = (hidden: boolean) => {
        for (const frame of frames())
          if (frame.hidden !== hidden) frame.hidden = hidden;
      };
      const setIn = (copy: HTMLElement, ...steps: readonly Values[]) => {
        const fields = fieldsIn(copy);
        for (const next of steps)
          hear(
            [...fields].flatMap(([name, all]) =>
              name in next ? write(all, next[name]!) : [],
            ),
          );
        const { attributes, properties } = appearanceOf(
          kindsIn(fields),
          Object.fromEntries([...fields].map(([name, all]) => [name, read(all)])),
        );
        for (const [name, value] of Object.entries(attributes))
          setAttrIfChanged(copy, name, value);
        for (const [name, value] of Object.entries(properties))
          if (copy.style.getPropertyValue(name) !== value)
            copy.style.setProperty(name, value);
        // A script may draw from those attributes, as it hears that Leaf has drawn the
        // page.
        copy.ownerDocument.dispatchEvent(new Event("lf-page-interface"));
      };
      // Sets a copy as the page stands, twice since a script may answer one setting by
      // changing another.
      const settle = (copy: HTMLElement) => {
        matchPage(copy.ownerDocument.documentElement, host);
        setIn(copy, values(), values());
      };
      // What setting `query` would change, or null once later work has begun.
      const impactOf = async (query: string, mine: number) => {
        open ??= openPages(authoredPage(get), host, frames());
        const [still, copy] = (await open) as [HTMLElement, HTMLElement];
        if (mine !== turn) return null;
        hide(false);
        if (!now) settle(still);
        settle(copy);
        // The page's observers hear of each before the next.
        await null;
        if (mine !== turn) return null;
        setIn(copy, settingsOf(query, kindsIn(fieldsIn(copy))));
        // A script may draw in the next frame.
        await new Promise((next) => nextFrame(() => setTimeout(next)));
        if (mine !== turn) return null;
        now ??= lookAt(still);
        const looks = [now, lookAt(copy)] as const;
        return { looks, changes: changesBetween(...looks) };
      };
      const picture = async (query: string) => {
        const impact = await impactOf(query, start());
        if (!impact) return;
        if (impact.changes.length) show(frames(), impact.looks, impact.changes);
        send(Message.Pictured({ option: impact.changes.length ? query : null }));
      };
      const findImpacts = async () => {
        const mine = start();
        const changing: string[] = [];
        for (const query of args.options) {
          const impact = await impactOf(query, mine);
          if (!impact) return;
          if (impact.changes.length) changing.push(query);
        }
        untried = false;
        hide(true);
        send(Message.Checked({ changing }));
      };
      const failed = (error: unknown) => {
        reportError(error);
        send(Message.Checked({ changing: [] }));
      };
      // Waits for a pause, as the form may be changing under a drag or as the user types.
      const recheck = (revised = false) => {
        if (revised) open = null;
        untried = true;
        start();
        if (!args.options.length) return;
        due = window.setTimeout(() => {
          const able = picturable(authoredPage(get), host);
          if (able && frames().length) {
            (args.pointed ? picture(args.pointed) : findImpacts()).catch(failed);
            return;
          }
          // The frames come and go with the ⓘs.
          open = null;
          send(Message.Checked({ changing: able ? [] : null }));
          if (able) recheck();
        }, 400);
      };
      yield* Effect.addFinalizer(() => Effect.sync(start));

      let shown = args.mine;
      fill();
      report("page");
      if (args.options.length && picturable(authoredPage(get), host))
        send(Message.Checked({ changing: [] }));
      if (args.interactive) {
        const signal = yield* Effect.abortSignal;
        const on = <K extends string>(
          target: EventTarget,
          types: readonly K[],
          hear: (event: (WindowEventMap & Record<string, Event>)[K]) => void,
          capture = false,
        ) => {
          for (const type of types)
            target.addEventListener(type, hear as (event: Event) => void, {
              capture,
              signal,
            });
        };
        const ours = ({ target }: Event) =>
          target instanceof Element &&
          (host.contains(target) || forms().includes((target as Control).form!));
        const setBy = ({ type, target }: Event) => {
          const control = target as Control;
          const sets = type === "click" ? "[type=radio], [type=checkbox]" : "";
          return control.form && control.matches(`:is(input, select, textarea)${sets}`)
            ? control.name
            : "";
        };
        // The last of the user's acts, and that act while it lasts: a press until its end,
        // as a tool of the page's own sets a field while a pointer drags it.
        let act: Event | null = null;
        const acting = () =>
          act && (act.eventPhase || act.type === "pointerdown") ? act : null;
        on(
          window,
          ACTS,
          (event) => {
            const asks = ASKS.includes(event.type);
            if (!event.isTrusted || act?.eventPhase) return;
            follow(event, asks);
            act = event;
            // What a script wrote before this, without an event, is no answer to it.
            if (answering && args.seen === count) giveBack(setBy(event));
            if (asks && !(event.target as Element).matches(":read-write"))
              answering = false;
          },
          true,
        );
        // On the window, after the page's own handlers, which may set other fields.
        on(window, ["input", "change", "click"], (event) => {
          if (telling || !ours(event)) return;
          const by = acting();
          if (answering && !by && args.seen === count) giveBack();
          if (!same(values(), last)) {
            // Of what a page sets as it answers an act on a field, that field alone is
            // set by hand. A tool of the page's own sets the field it sends the event
            // from. Until the page's scripts have run, the rest is what they start on.
            const hand = by && (setBy(by) || setBy(event));
            if (loaded) answered(last, hand);
            report(loaded ? "user" : "page", hand);
          }
        });
        yield* registered(() =>
          onPress((start) => {
            begin(start);
            return () => {
              if (held === start) release();
            };
          }),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => cancelRender(frame)));
        // Chrome on Android moves a slider as a finger lands on it, and leaves it there when
        // the finger goes on to scroll the page, which cancels the press.
        yield* registered(() =>
          onPress((start) => {
            const range = start.composedPath()[0];
            if (!(range instanceof HTMLInputElement) || range.type !== "range") return;
            if (!ours(start)) return;
            const { name, value } = range;
            const had = only(args.mine, (each) => each === name);
            return ({ type }) => {
              if (type !== "pointercancel" || range.value === value) return;
              range.value = value;
              tell([range]);
              report(loaded ? "user" : "page");
              send(Message.LeftAlone({ name, had }));
            };
          }),
        );
        const pressedIn = ({ target }: Event) => {
          const form = (target as Element)
            .closest(
              "button, label:has(> :is([type=radio], [type=checkbox])), [type=radio], [type=checkbox]",
            )
            ?.closest("form");
          return form && within(host, form) ? form : null;
        };
        const sends = ({ target }: Event) =>
          Boolean((target as Element).closest(`[${SUBMIT_ATTR}]`));
        // A press on a setting leaves the user where they are in the preview, so they can
        // tune the look of what has focus there.
        const pressedFromPreview = (event: Event) => {
          const at = document.activeElement;
          return Boolean(
            pressedIn(event) &&
            !sends(event) &&
            at &&
            at !== host &&
            host.contains(at) &&
            !((at as Control).form ?? at.closest("form")) &&
            // A sample whose page has nothing focused holds no one there.
            (args.sampleFocused || !at.matches("lf-sample iframe")),
          );
        };
        if (host.hasAttribute("controls")) followChanges(host, signal);
        // While a phone's keyboard types in a setting, the settings stand on it
        // (`--lf-keyboard`, defaults.css). A press that took focus as it starts would drop
        // them from under the finger, so the setting keeps it until the press has landed.
        const typedInOnKeyboard = (event: Event) => {
          const at = document.activeElement;
          return at instanceof HTMLElement &&
            at.matches(":read-write") &&
            pressedIn(event)?.contains(at) &&
            getComputedStyle(host).getPropertyValue("--lf-keyboard")
            ? at
            : null;
        };
        const leavesFocus = (event: Event) =>
          pressedFromPreview(event) || typedInOnKeyboard(event) !== null;
        on(host, ["mousedown"], (event) => {
          if (leavesFocus(event)) event.preventDefault();
        });
        on(host, ["click"], (event) => {
          const target = event.target as Element;
          // Sending ends the typing. Enter in a setting clicks the button too, with no
          // `detail`, and leaves the user there.
          if (event.detail && sends(event)) typedInOnKeyboard(event)?.blur();
          const control = target.closest("label")?.control;
          if (
            event.defaultPrevented ||
            !control ||
            target.closest("a, button, input") ||
            !leavesFocus(event)
          )
            return;
          // A label moves focus to its control as it presses it, and `click` doesn't.
          event.preventDefault();
          control.click();
        });
        const place = () => send(Message.Placed({ place: placeVersions(host) }));
        const placed = () => host.querySelector(".lf-playground-versions");
        on(window, ["resize"], () => {
          if (placed()) place();
        });
        on(
          host,
          ["click"],
          ({ target }) => {
            if (!placed() && (target as Element).closest("[data-lf-playground-keep]"))
              place();
          },
          true,
        );
        on(host, ["submit"], (event) => {
          const form = event.target as HTMLFormElement;
          const button = event.submitter as HTMLButtonElement | null;
          if (!within(host, form)) return;
          const method =
            button?.getAttribute("formmethod") ?? form.getAttribute("method");
          if (method?.toLowerCase() === "dialog") return;
          event.preventDefault();
          if (!button?.hasAttribute(SUBMIT_ATTR)) return;
          if (!loaded) ran();
          report("user");
          if (!placed()) place();
          const at = document.activeElement;
          const entered = at instanceof HTMLInputElement && at.form === form;
          const submitted = () =>
            send(
              Message.Submitted({
                button: ownIn(host, `[${SUBMIT_ATTR}]`).indexOf(button),
                entered,
                spoken: Object.fromEntries(
                  ownIn<HTMLOutputElement>(host, "output")
                    .filter((output) => !output.form || output.form === form)
                    .flatMap((output) => {
                      // A script's words for a value, such as “$7.50”, are its name's.
                      const shown = shownBy(host, output);
                      const controls = fieldsIn(host).get(shown);
                      const theirs =
                        controls &&
                        /number|value/.test(kindOf(controls)) &&
                        !said.get(output);
                      const name = output.name || (theirs && shown);
                      const text = wordsOf(get, output, { format: "lines" }).trim();
                      return name ? [[name, text]] : [];
                    }),
                ),
              }),
            );
          if (!Object.keys(args.aimed).length) return submitted();
          // A key sent the form while the pointer rests on a preset, so the words sent
          // with it may say what that preset would set. A task after the preview lets go
          // of it, any page script that redraws from the attributes has done so too.
          onceUnaimed = () => setTimeout(submitted);
          send(Message.StoppedAiming());
        });
        // A form with a field missing or wrong isn't sent, and the browser would say so in a
        // box of its own look, which no page can restyle. Leaf says it in a tooltip at the
        // first such field, until the user answers or leaves it. The browser fires `invalid`
        // at each such field for the press, and for a script's `checkValidity()` too, which
        // asks for no message.
        let pressed: "asks" | "told" | null = null;
        on(
          window,
          ["click"],
          ({ target }) => {
            const button = (target as Element).closest<HTMLButtonElement>(
              "button, input",
            );
            if (button?.type !== "submit" || !forms().includes(button.form!)) return;
            pressed = "asks";
            setTimeout(() => (pressed = null));
          },
          true,
        );
        on(
          window,
          ["invalid"],
          (event) => {
            const field = event.target as Control;
            if (!pressed || !forms().includes(field.form!)) return;
            event.preventDefault();
            if (pressed === "told") return;
            pressed = "told";
            const { valueMissing, customError } = field.validity;
            const says =
              valueMissing && !customError
                ? "Needs an answer"
                : field.validationMessage;
            // A field in a closed fold or tab takes no focus, and no browser opens it.
            reveal(field, () => {
              Focus.to(field, "press");
              const at = fieldWords(field);
              send(Message.HeldBack({ held: { says, at } }));
              // Leaf keeps the button where it was pressed (readings/user-place.ts,
              // `holdSetting`), which undoes the browser's own scroll to the field, and
              // moves the page where a fold opened above the button. So whether the
              // field shows is read after that.
              nextRender(() => {
                const words = document.querySelector(at) ?? field;
                if (!alreadyShown(words))
                  scrollIntoView(words, { block: "center", walk: true });
              });
            });
          },
          true,
        );
        on(window, ["input", "focusout"], (event) => {
          if (ours(event)) send(Message.HeldBack({ held: null }));
        });
        on(host, ["reset"], (event) => {
          const form = event.target as HTMLFormElement;
          if (!within(host, form) || event.defaultPrevented) return;
          // Leaf resets the form itself. The browser would do it once this event is over,
          // telling no script, to what the markup says rather than what a script filled
          // in as the page loaded, and would flatten the markup in an `<output>`.
          event.preventDefault();
          const fields = [...fieldsIn(host)].filter(([, all]) => all[0]!.form === form);
          const held = new Set(fields.flatMap(([, all]) => all));
          const moved = fields.flatMap(([name, all]) => write(all, startOf(name, all)));
          // A tool of the page's own, which may write a field as it hears an input event,
          // is put back in silence, as the browser would.
          for (const each of elementsOf(form))
            if (!held.has(each)) write([each], read(copies([each])));
          // One that a script asks for as the page loads takes back nothing of the user's.
          if (!loaded) return;
          send(Message.WasReset({ form: forms().indexOf(form) }));
          tell(moved);
          slide();
          report("user");
        });
        // Once the page's scripts have run, what they left in a field the user hasn't set
        // is what it starts on. They then hear what the user has set, and have the last
        // word on what they work out from it.
        const ran = () => {
          if (loaded || signal.aborted) return;
          loaded = true;
          const fields = [...fieldsIn(host)];
          for (const [name, all] of fields) {
            const start = read(all);
            const own = args.mine[name];
            // `fill` left the user's own there, or as near it as a slider now reaches.
            if (own) write(all, own.value);
            if (!own || !same(start, read(all)))
              starts.set(name, { markup: authored(all), start });
          }
          fill();
          tell(
            fields.flatMap(([name, all]) =>
              name in args.mine ? all.filter((each) => !unpicked(each)) : [],
            ),
          );
          replayed();
          report("script");
          if (placed()) place();
          recheck();
          check(host);
        };
        on(document, ["lf-page-interface"], () => queueMicrotask(ran));
        void afterPresentation(ran);
        // A widget drawn late may hold a field.
        on(host, ["lf-layout"], (event) => {
          if (event.target === host) return;
          if (same(values(), last)) return;
          fill();
          report("page");
        });
      }

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const redrawn = next.children !== args.children;
          const aimed = next.pointed !== args.pointed;
          const previewed = !same(next.aimed, args.aimed);
          args = next;
          if (previewed) say();
          if (onceUnaimed && !Object.keys(next.aimed).length) {
            onceUnaimed();
            onceUnaimed = null;
          }
          if (redrawn && loaded) recheck(true);
          if (aimed && args.pointed) {
            picture(args.pointed).catch(failed);
          } else if (aimed) {
            start();
            hide(true);
            if (untried) recheck();
          }
          if (!redrawn && (next.seen !== count || same(next.mine, shown))) return;
          const writing = document.activeElement;
          const caret =
            writing instanceof HTMLInputElement ||
            writing instanceof HTMLTextAreaElement
              ? ([writing.selectionStart, writing.selectionEnd] as const)
              : null;
          const moved = fill();
          shown = next.mine;
          if (redrawn) {
            // A script hears the values a new version starts its fields on.
            const fields = [...fieldsIn(host)];
            const anew = fields.filter(([name, all]) => !same(read(all), last[name]));
            last = values();
            say();
            if (loaded)
              tell([
                ...new Set([
                  ...moved,
                  ...anew.flatMap(([, all]) => all.filter((each) => !unpicked(each))),
                ]),
              ]);
          } else if (!moved.length) return;
          else if (loaded) tell(moved);
          // A press of the user's own, such as a preset, is theirs to answer as they will.
          if (next.acted && !redrawn) {
            answering = false;
            slide();
          } else if (loaded) replayed();
          // The user goes on writing where they were.
          if (caret && caret[0] !== (writing as HTMLInputElement).selectionStart)
            (writing as HTMLInputElement).setSelectionRange(...caret);
          report(!loaded ? "page" : next.acted ? "user" : "script");
        }),
      );
    }),
  );

const TRIAL = new CSSStyleSheet();

/** Where the row of versions stands so that its coming moves no button: after them, or,
 *  where the form grows up from its end, before the first node on their line. Where the form
 *  grows from its middle, or a little down too, room under the buttons (`under`) makes up
 *  the difference. Each is tried with a row as tall as it gets, and taken away before the
 *  page is drawn. */
const placeVersions = (host: HTMLElement): typeof Place.Type => {
  const sends = ownIn(host, `[${SUBMIT_ATTR}]`);
  const line = sends.at(-1)!.parentElement!;
  const send = sends.find((each) => each.parentElement === line)!;
  const box = send.getBoundingClientRect();
  const first = [...line.children].find((each) => {
    const { top, bottom, width } = each.getBoundingClientRect();
    return width && drawnFrom(each) && top < box.bottom && bottom > box.top;
  });
  // Nothing moves where nothing is laid out.
  if (!first) return AFTER;
  // As though no versions stood here yet.
  const tryWith = (under = "") =>
    TRIAL.replaceSync(`
      .lf-playground-versions:not(.lf-playground-trial) { display: none !important; }
      lf-playground { --lf-playground-held: auto !important; }
      [data-lf-playground-under] { padding-block-end: var(--lf-playground-was) !important; }
      ${under && `:has(> .lf-playground-trial) { padding-block-end: ${under} !important; }`}
    `);
  tryWith();
  document.adoptedStyleSheets.push(TRIAL);
  const at = send.getBoundingClientRect().top;
  const moved = () => send.getBoundingClientRect().top - at;
  const deck = host.hasAttribute("controls") && host.querySelector(":scope > form");
  const height = deck ? deck.getBoundingClientRect().height : 0;
  const full = deck && height >= parseFloat(getComputedStyle(deck).maxHeight) - 0.05;
  const row = document.createElement("div");
  row.className = "lf-playground-versions lf-playground-trial";
  // What was sent stands alone in an author's layout, and Leaf's keeps two lines at most.
  row.style.blockSize = deck ? "100dvh" : "var(--lf-playground-sent)";
  [...line.children].findLast((each) => each.matches("button, input"))!.after(row);
  const below = moved();
  first.before(row);
  const above = moved();
  const pad = parseFloat(getComputedStyle(line).paddingBlockEnd);
  tryWith(`${pad + 100}px`);
  const lifts = above - moved();
  row.remove();
  document.adoptedStyleSheets.pop();
  const place = { before: drawnFrom(first)!.key, under: null, held: null };
  // Leaf's own settings give the row its height, and scroll.
  if (deck && Math.abs(below) >= 0.05)
    return { ...place, held: full ? "100dvh" : `${height}px` };
  if (Math.abs(below) <= (lifts > 0 ? 0.05 : Math.abs(above))) return AFTER;
  return above > 0.05 && lifts > 0
    ? { ...place, under: [pad, pad + (100 * above) / lifts] }
    : place;
};

const unpicked = (control: Control) =>
  control.type === "radio" && !(control as HTMLInputElement).checked;

// Has the page's scripts hear what moved, as `tell` says.
const hear = (moved: readonly Control[]) => {
  const heard = moved.filter((control) => !unpicked(control));
  for (const control of heard.length ? heard : moved) tellSet(control);
};

const kindsIn = (fields: ReadonlyMap<string, readonly Control[]>) =>
  [...fields].map(([name, all]) => ({
    name,
    kind: kindOf(all),
    options: optionsIn(all),
  }));

const labelOn = (button: HTMLButtonElement) =>
  (button.ariaLabel || button.innerText || button.value).replace(/\s+/g, " ").trim();

/** What an author has to hear as the page is checked, since the user would lose something
 *  without a word: a field that isn't held as they wrote it, and a preset or an output
 *  that names what isn't there. */
function check(host: HTMLElement) {
  const wrong = (text: string) => reportFailure(host, new Error(text));
  const fields = fieldsIn(host);
  for (const [name, all] of fields) {
    const again = all.find(
      (control, at) =>
        ["radio", "checkbox"].includes(control.type) &&
        all.slice(0, at).some(({ value }) => value === control.value),
    );
    if (again)
      wrong(
        `field ${name} has two controls of value ${again.value}; give each a value of its own`,
      );
    if (ownIn(host, `[${SUBMIT_ATTR}][name="${CSS.escape(name)}"]`).length)
      wrong(`${name} names both a field and a submit button`);
  }
  const unnamed = ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`).filter(
    ({ name }) => !name,
  );
  if (unnamed.length > 1)
    wrong(
      `submit buttons ${unnamed.map(labelOn).join(" and ")} have no name, so the answer can't say which was pressed; give them one name, and each a value of its own`,
    );
  for (const { name } of ownIn<Control>(host, 'input[type="file"][name]'))
    wrong(`field ${name} is a file, which a choice can't hold`);
  const sent = sentForm(host);
  for (const slot of ownIn(host, "output[for]")) {
    const key = (slot.getAttribute("for") ?? "").trim();
    const field = fields.get(shownBy(host, slot));
    if (key && !/\s/.test(key) && !field)
      wrong(
        `<output for="${key}"> names no field, or one with no value to show, such as a password`,
      );
    if (
      sent &&
      slot.matches("output[name] *") &&
      field?.some(({ form }) => form !== sent)
    )
      wrong(
        `<output for="${key}"> stands in an <output name>, which is sent, and names a field of a view form, which isn't`,
      );
  }
  const known = kindsIn(fields);
  for (const preset of document.querySelectorAll<HTMLButtonElement>(
    `button[commandfor="${CSS.escape(host.id)}"][command="--set"]`,
  )) {
    const label = preset.textContent?.trim();
    // A comment on it would land on the box around it.
    if (!preset.id)
      console.warn(
        `preset ${label} of <lf-playground id="${host.id}"> has no id; give it one, so that the user can comment on it.`,
      );
    const settings = settingsOf(preset.value, known);
    const data = new URLSearchParams(preset.value);
    for (const [name, given] of data)
      if (!fields.has(name)) wrong(`preset ${label} names no field ${name}`);
      else if (
        given &&
        Array.isArray(settings[name]) &&
        !settings[name].includes(given)
      )
        wrong(`preset ${label} sets ${name} to ${given}, which it can't hold`);
    for (const [name, value] of Object.entries(settings)) {
      const own = copies(fields.get(name)!);
      write(own, value);
      if (
        !same(read(own), value) ||
        own.some(
          ({ validity }) =>
            validity.rangeOverflow || validity.rangeUnderflow || validity.stepMismatch,
        )
      )
        wrong(
          `preset ${label} sets ${name} to ${data.getAll(name).join(" ") || "nothing"}, which it can't hold${
            typeof value === "number" && Number.isFinite(value)
              ? `; its min, max and step make that ${words(read(own))}`
              : ""
          }`,
        );
    }
  }
  const nameless = ownIn<Control>(host, "input, select, textarea").filter(
    (control) => control.form && !control.name && kept(control) && drawnFrom(control),
  );
  if (nameless.length)
    console.warn(
      `<lf-playground id="${host.id}"> doesn't record ${nameless.map((each) => (each.cloneNode() as Element).outerHTML.replace(/<\/.*/, "")).join(", ")}, which has no name. Give a field a name to record it, or form="" to leave it out of the form.`,
    );
}

/* The height of a form sticking over the preview in Leaf's layout, so that the preview's
 * own sticky headers and keyboard landings clear it, and of the buttons at its foot, so
 * that on a phone a setting shows over them. No CSS reads another box's height. */
const sticking = (host: HTMLElement, changes: Stream.Stream<FormArgs>) =>
  changes.pipe(
    // A new version may bring another form or footer.
    Stream.changesWith((before, after) => before.children === after.children),
    Stream.switchMap(() =>
      listenEvents<Msg>((send) => {
        const deck = host.querySelector(":scope > form");
        const foot = deck?.querySelector(":scope > footer");
        const measure = () => {
          // Safari leaves the field typed in where it was as the form shrinks for the
          // keyboard, which can put it behind the buttons.
          scrollIntoView(deck?.querySelector(":read-write:focus"), {
            within: deck,
            kept: true,
          });
          // A rail begins under the view's settings, level with the preview.
          const view = host
            .querySelector(":scope > form ~ form")
            ?.getBoundingClientRect();
          const at = Math.round(
            (view?.bottom ?? host.getBoundingClientRect().top) + scrollY,
          );
          send(
            Message.MeasuredDeck({
              // How far down the page it begins, where the first window shows it, so that a
              // column ends where that window does rather than under Leaf's own button.
              at: at < innerHeight / 2 ? at : 0,
              height:
                deck && getComputedStyle(deck).position === "sticky"
                  ? Math.round(deck.getBoundingClientRect().height)
                  : 0,
              // Less the room under them, which the stylesheet sets and adds back.
              foot: foot
                ? Math.ceil(
                    foot.getBoundingClientRect().height -
                      parseFloat(getComputedStyle(foot).paddingBlockEnd),
                  )
                : 0,
            }),
          );
        };
        // A form deeper in the author's own layout sticks as their CSS says.
        if (!deck) return measure();
        // A setting that shortens the page would bring its end, and the form with it, up
        // from under the finger. The press says so as it begins, since a page script that
        // hears this write redraws from the settings, which would take back the one being
        // set.
        const listening = new AbortController();
        const { signal } = listening;
        const stay = () => {
          const { top, bottom } = host.getBoundingClientRect();
          const room = Math.round(Math.min(bottom, innerHeight) - top);
          host.style.setProperty("--lf-playground-room", `${room}px`);
        };
        for (const type of ["pointerdown", "keydown"])
          deck.addEventListener(type, stay, { capture: true, signal });
        // The height of the buttons sets the form's, which a size delivery can't change.
        let frame = 0;
        const observer = sizeObserver(() => {
          cancelRender(frame);
          frame = nextRender(measure);
        });
        observer.observe(deck);
        if (foot) observer.observe(foot);
        return () => {
          cancelRender(frame);
          observer.disconnect();
          listening.abort();
        };
      }),
    ),
  );

const Form = Mount.makeStream(
  "PlaygroundForm",
  { args: FormArgs },
  (host: HTMLElement, args, changes) =>
    Stream.mergeAll(
      [
        reading(host, args, changes),
        ...(args.interactive && host.hasAttribute("controls")
          ? [sticking(host, changes)]
          : []),
      ],
      { concurrency: "unbounded" },
    ),
);

// ---------- the author's nodes ----------

const attrOf = (node: SourceElement, name: string) =>
  (node.attrs[name] ?? "").toLowerCase();

const sends = (node: SourceElement, form: SourceElement): boolean => {
  const type = attrOf(node, "type");
  const invokes = "commandfor" in node.attrs || "command" in node.attrs;
  return (
    (node.tag === "button"
      ? type === "submit" || (!["button", "reset"].includes(type) && !invokes)
      : node.tag === "input" && type === "submit") &&
    (node.attrs.formmethod ?? form.attrs.method ?? "").toLowerCase() !== "dialog"
  );
};

const isPreset = (node: SourceElement, id: string | undefined) =>
  node.tag === "button" &&
  node.attrs.commandfor === id &&
  node.attrs.command === "--set";
const isControl = ({ tag }: SourceElement) =>
  ["input", "select", "textarea"].includes(tag);

// An option draws itself where it holds any element but its radio button, its `<small>`, and
// its name where that wears the recommendation's chip.
const drawsItself = ({ children }: SourceElement) =>
  elementChildren(children).some(
    (each) =>
      !["input", "small"].includes(each.tag) &&
      !(each.attrs.class ?? "").split(/\s+/).includes("lf-recommended"),
  );

/** The options of `setting`, a fieldset of radios or presets, with what each sets, as form
 *  data, and the words of its `<small>`. */
const optionsOf = (setting: SourceElement, id: string | undefined) =>
  elementChildren(setting.children).flatMap((node) => {
    const own = elementChildren(node.children);
    const { name, value } =
      own.find((each) => attrOf(each, "type") === "radio")?.attrs ?? {};
    const query = isPreset(node, id)
      ? (node.attrs.value ?? "")
      : name && value !== undefined
        ? new URLSearchParams([[name, value]]).toString()
        : null;
    return query === null
      ? []
      : [{ node, query, small: own.find(({ tag }) => tag === "small") }];
  });
type Options = ReturnType<typeof optionsOf>;

function partsOf({ children = [], attrs = {}, readonly, id }: Props) {
  const all: { node: SourceElement; around: readonly SourceElement[] }[] = [];
  const visit = (nodes: readonly SourceNode[], around: readonly SourceElement[]) => {
    for (const node of elementChildren(nodes)) {
      // A playground inside it, inert markup and a quotation are none of its own.
      if (
        node.tag === "lf-playground" ||
        node.tag === "template" ||
        node.opaque ||
        "data-lf-readonly" in { ...node.marks, ...node.attrs }
      )
        continue;
      all.push({ node, around });
      visit(node.children, [...around, node]);
    }
  };
  visit(children, []);

  const forms: SourceElement[] = [];
  const radios = new Map<string | undefined, SourceElement>();
  const picks = new Map<SourceElement, SourceElement>();
  const settings = new Map<SourceElement, Options>();
  const plain = new Set<SourceElement>();
  for (const { node, around } of all) {
    if (node.tag === "form") forms.push(node);
    if (isControl(node) && attrOf(node, "type") === "radio" && node.attrs.name) {
      radios.set(node.attrs.id, node);
      const label = around.find(({ tag }) => tag === "label");
      if (label) picks.set(label, node);
    }
    const options = node.tag === "fieldset" ? optionsOf(node, id) : [];
    if (!options.length) continue;
    settings.set(node, options);
    if (
      !around.some((each) => each.tag === "form" && each !== forms[0]) &&
      !options.some((option) => drawsItself(option.node))
    )
      plain.add(node);
  }
  if (!forms.length) throw new Error("playground needs a <form> holding its fields");

  // A `for` or a `form` may name what comes after it.
  const submits: { node: SourceElement; form: SourceElement }[] = [];
  const drawn = new Set<SourceElement>();
  for (const { node, around } of all) {
    const radio = node.tag === "label" && node.attrs.for && radios.get(node.attrs.for);
    if (radio) picks.set(node, radio);
    const form =
      "form" in node.attrs
        ? forms.find(({ attrs }) => attrs.id === node.attrs.form)
        : around.find(({ tag }) => tag === "form");
    if (form && sends(node, form)) submits.push({ node, form });
    if (["button", "form"].includes(node.tag) || isControl(node) || picks.has(node))
      for (const each of [...around, node]) drawn.add(each);
  }
  if (new Set(submits.map(({ form }) => form)).size > 1)
    throw new Error(
      "playground sends one form, and two have a submit button; give each its own lf-playground",
    );
  if (!submits.length && !readonly && !Object.hasOwn(attrs, "settled"))
    throw new Error(
      "playground asks a question that no button sends; give its <form> a submit button, or mark one that only explores `settled`",
    );
  return {
    submits: submits.map(({ node }) => node),
    sent: submits[0]?.form,
    picks,
    drawn,
    settings,
    /** The settings whose options take an ⓘ where its pictures can open. A view form's take
     *  none, since the preview under them shows what they set. */
    plain,
  };
}

/** The elements that take the words of Leaf's headings (`--lf-playground-part`,
 *  `../defaults.css`) as their names, as a `<legend>` would name them. The settings' own
 *  name goes to the fieldset that holds them all, or else to their form. */
function headed(children: readonly SourceNode[], sent: SourceElement | undefined) {
  const names = new Map<SourceElement, string>();
  const name = (node: SourceElement, words: string) => {
    if (!("aria-label" in node.attrs)) names.set(node, words);
  };
  const plain = (node: SourceElement) =>
    node.tag === "fieldset" &&
    !elementChildren(node.children).some(({ tag }) => tag === "legend");
  const forms = elementChildren(children).filter(({ tag }) => tag === "form");
  for (const form of forms) {
    const parts = elementChildren(form.children).filter(
      (node) =>
        !["footer", "button"].includes(node.tag) && attrOf(node, "type") !== "hidden",
    );
    if (!parts.length) continue;
    const presets = parts.filter(
      (node) =>
        node.tag === "fieldset" &&
        elementChildren(node.children).some(({ attrs }) => attrs.command === "--set"),
    );
    for (const each of presets.filter(plain)) name(each, "Presets");
    const [first, ...others] = parts.filter((node) => !presets.includes(node));
    const holdsAll = first && !others.length && plain(first);
    if (sent) name(holdsAll ? first : form, form === sent ? "Choices" : "View");
  }
  return names;
}

/** Leaf's own button, which stands among the buttons of settings that stick at a phone's
 *  foot (`../defaults.css`), so that neither covers the other. */
const SEAT: SourceElement = {
  tag: "lf-icon",
  key: "leaf-seat",
  attrs: { "data-lf-gen": "1" },
  children: [],
};

// ---------- Leaf's state ----------

const { props: playgroundProps, RecordAction } = widgetContract<LfPlayground>();
const Props = Schema.Struct(playgroundProps);
type Props = typeof Props.Type;

const tunedIn = (state: Props["state"]): Settings => {
  const { values, scripted } = state?.tune?.detail ?? {};
  return isRecord(values) ? settingsWith(values, scripted) : {};
};

const sentIn = (state: Props["state"]): Values | null => {
  const values = state?.choose?.detail.values;
  return isRecord(values) ? values : null;
};

/** The versions the user keeps: what each sets, as form data and by field, and its number. */
const keptIn = (state: Props["state"], fields: readonly Field[]) =>
  Object.entries(state?.keep?.units ?? {}).flatMap(([query, { detail }], at) =>
    detail.kept
      ? [{ query, values: settingsOf(query, fields), number: `Version ${at + 1}` }]
      : [],
  );

// ---------- messages & model ----------

// The option whose ⓘ the user aims at, and its setting, by the keys of the author's nodes,
// and its turn among the page's tooltips.
const Tip = Schema.Struct({
  setting: Schema.String,
  option: Schema.String,
  turn: Schema.Number,
});

/** What the first field that holds the form back needs, and the words a tooltip says it
 *  beside, by their selector. */
const HeldBack = Schema.Struct({ says: Schema.String, at: Schema.String });
// The words that name the field the user is on, or the field where none do: a group of
// radios by its legend, where its fieldset holds no other setting, and any other by its
// label.
const fieldWords = (field: Control) => {
  const group = field.type === "radio" && field.closest("fieldset");
  const named =
    group &&
    group.querySelector(":scope > legend") &&
    [...group.querySelectorAll<Control>("input, select, textarea")].every(
      ({ name }) => name === field.name,
    );
  if (named) return "fieldset:focus-within:not(:has(fieldset:focus-within)) > legend";
  const label = field.labels?.[0];
  if (!label) return ":focus";
  return label.contains(field)
    ? "label:focus-within"
    : `label[for="${CSS.escape(field.id)}"]`;
};

/** Where the row of versions stands (`placeVersions`): the key of the node it comes before,
 *  or null after the buttons. */
const Place = Schema.Struct({
  before: Schema.NullOr(Schema.String),
  /** The padding under the buttons, in px, as it was and with the room added. */
  under: Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number])),
  /** The height Leaf's own settings keep as the row comes. */
  held: Schema.NullOr(Schema.String),
});
const AFTER: typeof Place.Type = { before: null, under: null, held: null };

const Buttons = Schema.Array(
  Schema.Struct({ says: Schema.String, value: Schema.String, shut: Schema.Boolean }),
);

export const PlaygroundMessage = UiSchema.TaggedEnum({
  /** `by` is whose what has moved is: the user's, a script's that worked it out from what is
   *  theirs, which was then `over`, or the page's own. The user set `hand` themselves,
   *  whichever it is. `acting` while an act of theirs is under way, whose end records it. */
  Read: {
    fields: Schema.Array(Field),
    seen: Schema.Number,
    by: Schema.Literals(["user", "script", "page"]),
    acting: Schema.Boolean,
    over: Settings,
    hand: Schema.NullOr(Schema.String),
    needs: Schema.Boolean,
    buttons: Buttons,
  },
  Paused: {},
  ReadLog: {},
  Recorded: { settings: Settings, delivery: Schema.String },
  /** A finger that went on to scroll left a slider as it was, with what `mine` had. */
  LeftAlone: { name: Schema.String, had: Settings },
  /** `whole` for a version, which comes back as it was, over what a script answers. */
  PressedPreset: { query: Schema.String, whole: Schema.Boolean },
  PressedKeep: {},
  AimedPreset: { query: Schema.String, option: Schema.String },
  LeftPreset: { query: Schema.String },
  StoppedAiming: {},
  AimedOption: { option: Schema.NullOr(Schema.String) },
  /** The pointer or the keys reached an option's ⓘ, or left it, the pointer for the option
   *  around it (`near`). */
  AimedInfo: { tip: Schema.NullOr(Tip), near: Schema.NullOr(Schema.String) },
  /** A press on an ⓘ, which keeps its picture open, or closes the one it kept. */
  PressedInfo: { tip: Tip },
  PutAway: { below: Schema.Number },
  /** The option whose picture is drawn, as form data. */
  Pictured: { option: Schema.NullOr(Schema.String) },
  /** Which options would change what the preview shows, as form data, or null where no
   *  copy of the page can say. */
  Checked: { changing: Schema.NullOr(Schema.Array(Schema.String)) },
  /** Enter in a field submits by the first button. `spoken` is what each `<output name>`
   *  said. */
  Submitted: {
    button: Schema.Number,
    entered: Schema.Boolean,
    spoken: Schema.Record(Schema.String, Schema.String),
  },
  HeldBack: { held: Schema.NullOr(HeldBack) },
  WasReset: { form: Schema.Number },
  PressedKey: { button: Schema.NullOr(Schema.Number) },
  SampleFocused: { focused: Schema.Boolean },
  Placed: { place: Place },
  MeasuredDeck: { at: Schema.Number, height: Schema.Number, foot: Schema.Number },
});
const Message = PlaygroundMessage;
type Msg = typeof Message.Type;

const Model = Schema.Struct({
  fields: Schema.Array(Field),
  seen: Schema.Number,
  /** The settings that are the user's rather than the page's. */
  mine: Settings,
  needs: Schema.Boolean,
  buttons: Buttons,
  acted: Schema.Boolean,
  /** What the log held of them, but for the ones this tab has given it that it has yet to
   *  answer (`sent`), and whether it has yet to be given `mine`. */
  logged: Settings,
  sent: Schema.Array(Settings),
  unsent: Schema.Boolean,
  /** The last of those it refused, until it takes a later one or all are answered. */
  owed: Schema.NullOr(Settings),
  aimed: Schema.NullOr(Schema.String),
  shown: Schema.Boolean,
  near: Schema.NullOr(Schema.String),
  /** The ⓘ the user is on, and how its picture stands: while the pointer or the keys are
   *  on it (`aimed`), kept by a press (`pinned`), or put away by Escape, a press elsewhere
   *  or a second press of the ⓘ that kept it while they are still on it (`away`). */
  tip: Schema.NullOr(Tip),
  held: Schema.Literals(["aimed", "pinned", "away"]),
  /** The option whose picture is drawn. */
  pictured: Schema.NullOr(Schema.String),
  heldBack: Schema.NullOr(HeldBack),
  /** The options that take an ⓘ (`Checked`). */
  changing: Schema.NullOr(Schema.Array(Schema.String)),
  deck: Schema.NullOr(
    Schema.Struct({ at: Schema.Number, height: Schema.Number, foot: Schema.Number }),
  ),
  sampleFocused: Schema.Boolean,
  place: Place,
});
type Model = typeof Model.Type;

const Pause = Command.make("PlaygroundPause", { mode: "switch" }, () =>
  Effect.as(Effect.sleep(PAUSE_MS), Message.Paused()),
);

const Root = Renderer.ref<HTMLElement>("Playground.root");

const PressForm = Command.make(
  "PlaygroundPress",
  { args: { button: Schema.NullOr(Schema.Number) } },
  ({ button }) =>
    Effect.gen(function* () {
      const host = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(Root));
      const buttons = host ? ownIn<HTMLButtonElement>(host, `[${SUBMIT_ATTR}]`) : [];
      const form = buttons[0]?.form;
      if (button !== null) buttons[button]?.click();
      else if (form) window.HTMLFormElement.prototype.reset.call(form);
      return Component.noop;
    }),
);

const valuesOf = (fields: readonly Field[]): Values =>
  Object.fromEntries(fields.map(({ name, value }) => [name, value]));

const holds = (values: Values, part: Values) =>
  Object.entries(part).every(([name, value]) => same(values[name], value));

export const PlaygroundMine = Kept.atom({
  key: "mine",
  schema: Schema.UndefinedOr(Settings),
  defaultValue: () => undefined,
});
export const PlaygroundLogged = Kept.atom({
  key: "logged",
  schema: Schema.UndefinedOr(Settings),
  defaultValue: () => undefined,
});

/** Keep settings the log has yet to have, with what it held as they were set: each by
 *  itself, so that where the tab's store has no room for both, the user's own are kept. */
const hold = (props: Props, held: Pick<Model, "mine" | "logged"> | undefined) =>
  props.readonly || !props.id
    ? []
    : [
        PlaygroundMine.set(props, held?.mine),
        PlaygroundLogged.set(props, held?.logged),
      ];

const heldIn = (props: Props) => {
  const mine = PlaygroundMine.read(props);
  const logged = PlaygroundLogged.read(props);
  return mine !== undefined && logged !== undefined ? { mine, logged } : null;
};

type Step = Component.Step<Model, Msg, never> & { readonly props: Props };

/** `mine` becomes the user's own, to be recorded once their act is over, or once they
 *  pause where none is under way (`acting`). */
const set = ($: Step, model: Model, mine: Settings, acting = false) =>
  $.set({ ...model, mine, unsent: true, acted: true }).run(
    acting ? Command.interrupt(Pause) : Pause.make(),
    ...hold($.props, { mine, logged: model.logged }),
  );

/** Whether a field's value is the user's: one the page doesn't start it on, or one they
 *  changed after sending another. */
const theirs = ({ state }: Props, { name, start }: Field, value: Json) => {
  const sent = sentIn(state);
  return (
    !same(value, start) || Boolean(sent && name in sent && !same(sent[name], value))
  );
};

const over = (props: Props, { mine, fields }: Model, settings: Settings): Settings => ({
  ...only(mine, (name) => !(name in settings)),
  ...only(settings, (name, { value }) =>
    fields.some((field) => field.name === name && theirs(props, field, value)),
  ),
});

/** The log's settings as they stand now, with what this tab changed from the ones it had
 *  read (`logged`) over them. */
const rebased = (logged: Settings, mine: Settings, now: Settings): Settings => ({
  ...only(now, (name) => name in mine || !(name in logged)),
  ...only(mine, (name, setting) => !same(setting, logged[name])),
});

const record = ($: Step, model = $.model) => {
  const { mine: settings, sent } = model;
  const scripted = scriptedIn(settings);
  return $.set({ ...model, unsent: false, sent: [...sent, settings] }).run(
    Command.interrupt(Pause),
    RecordAction.withAdmission({
      verb: "tune",
      detail: { values: valuesIn(settings), ...(scripted.length && { scripted }) },
    }).pipe(Command.map((delivery) => Message.Recorded({ settings, delivery }))),
  );
};

/** Whether the picture of the ⓘ stands. */
const stands = (held: Model["held"]) => held === "aimed" || held === "pinned";

function submissionState(
  props: Props,
  model: Model,
  submits: readonly SourceElement[],
) {
  const sent = sentIn(props.state);
  if (!sent) return { sent, sender: undefined, matchesSubmitted: false };
  return {
    sent,
    sender:
      submits.find(
        ({ attrs }, at) =>
          attrs.name &&
          sent[attrs.name] === (model.buttons[at]?.value ?? attrs.value ?? ""),
      ) ?? submits.find(({ attrs }) => !attrs.name),
    matchesSubmitted: holds(sent, sending(model)),
  };
}

const sending = ({ fields }: Model): Values =>
  valuesOf(fields.filter(({ sent, disabled }) => sent && !disabled));

const settled = ({ attrs }: Props) => Object.hasOwn(attrs, "settled");

// ---------- Playground component ----------

const AWAY = PlaygroundMessage.AimedOption({ option: null });

const asButton = (drawn: ReturnType<typeof renderSource<Msg>>) =>
  drawn as PressButton<Msg>;

const SampleHost = Html.component({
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
      onChange: (reports) =>
        Message.SampleFocused({ focused: reports.some((each) => each.focusedSample) }),
    },
  },
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  parts: () => ({}),
});

/** Where CSS reads each field that `values` has, on the tag. */
function appearanceOf(
  fields: readonly Pick<Field, "name" | "kind">[],
  values: Values,
): Appearance {
  const attributes: Record<string, string> = {};
  const properties: Record<string, string> = {};
  for (const { name, kind } of fields) {
    const value = values[name];
    if (value === undefined || !/^[\w-]+$/.test(name)) continue;
    attributes[`data-lf-playground-field-${name}`] = words(value);
    const property = `--lf-playground-field-${name}`;
    const declared =
      kind === "text" ? JSON.stringify(words(value)) : words(value) || "initial";
    if (declaresCustomProperty(property, declared)) properties[property] = declared;
  }
  return { attributes, properties };
}

export const Playground = Html.component({
  name: "Playground",
  props: Props,
  model: Model,
  message: Message,
  reads: {
    agent: AgentName,
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? Message.PressedPreset({ query: ask.value, whole: false })
          : undefined,
      report: ({ fields }) => ({
        outputs: { values: fields.length ? valuesOf(fields) : null },
      }),
    },
    putAway: {
      provider: OpenTooltips,
      optional: true,
      report: ({ tip, held }) => (stands(held) && tip?.turn) || 0,
      onChange: (below) => Message.PutAway({ below }),
    },
  },
}).make({
  init: ({ props }) => {
    const held = heldIn(props);
    return {
      fields: [],
      seen: 0,
      sampleFocused: false,
      needs: false,
      buttons: [],
      mine: held?.mine ?? tunedIn(props.state),
      acted: false,
      logged: held?.logged ?? tunedIn(props.state),
      sent: [],
      unsent: Boolean(held),
      owed: null,
      aimed: null,
      shown: false,
      near: null,
      tip: null,
      held: "aimed",
      pictured: null,
      heldBack: null,
      changing: null,
      deck: null,
      place: AFTER,
    };
  },
  update: {
    Read: ($, { fields, seen, by, acting, over: then, hand, needs, buttons }) => {
      const held = $.model.mine;
      const before = valuesOf($.model.fields);
      const moved = ({ name, value }: Field) => !same(before[name], value);
      // Once the form moves, as on an undo, it shows, though the pointer may still be on
      // a preset.
      const shown = $.model.shown && !fields.some(moved);
      const model = { ...$.model, fields, seen, needs, buttons, shown };
      const byHand = (field: Field) => field.name === hand && moved(field);
      // One that was theirs already and that this gesture leaves alone is theirs still.
      const own = (field: Field) =>
        (field.name in held && !moved(field)) ||
        (field.answers && byHand(field)) ||
        theirs($.props, field, field.value);
      const read = fields.filter((field) =>
        by === "user"
          ? own(field)
          : byHand(field) ||
            // One the log has changed since the form was read isn't a script's.
            (by === "script" &&
              held[field.name]?.scripted &&
              same(then[field.name], held[field.name])),
      );
      const mine = {
        ...(by !== "user" && held),
        ...Object.fromEntries(
          read.map((field) => {
            const { name, value } = field;
            const was = held[name];
            // A value stays set by whoever set it until another takes its place.
            const unchanged = !moved(field) || same(was?.value, value);
            const scripted = !byHand(field) && !(unchanged && was?.scripted === false);
            return [name, { value, scripted }];
          }),
        ),
      };
      if (by === "script") return { ...model, mine };
      if (same(mine, model.mine)) return model;
      return set($, model, mine, acting);
    },
    Paused: ($) => {
      const { props, model } = $;
      if (!model.unsent || !props.state?.tune?.available) return $;
      return same(model.mine, tunedIn(props.state))
        ? $.evolve({ unsent: false }).run(...hold(props, undefined))
        : record($);
    },
    // The log moved: another tab, an undo, or the page can record at last.
    ReadLog: ($) => {
      const { mine, logged, sent, unsent } = $.model;
      const next = tunedIn($.props.state);
      // The page shows what this tab gave the log at once.
      if (sent.length && same(sent.at(-1), next))
        return $.evolve({ ...(!unsent && { mine: next }), acted: false });
      if (!unsent)
        return $.evolve({
          mine: next,
          ...(!sent.length && { logged: next }),
          acted: false,
        });
      // What this tab has set or put back since stands over what another one recorded.
      const merged = rebased(logged, mine, next);
      return $.evolve({ mine: merged, logged: next, acted: false }).run(Pause.make());
    },
    // Kept until the server has it. Refused, it is theirs still, with what they have set
    // since over it, and goes again where another device's settings had come first.
    Recorded: ($, { settings, delivery }) => {
      const { mine, unsent } = $.model;
      const sent = $.model.sent.filter((each) => each !== settings);
      // Each holds the whole form, so it is all the log held as it took it.
      const [logged, owed] =
        delivery === "admitted"
          ? [settings, null]
          : [$.model.logged, delivery === "refused" ? settings : $.model.owed];
      if (sent.length)
        return $.evolve({ sent, owed, logged }).run(
          ...(unsent ? [] : hold($.props, { mine: sent.at(-1)!, logged })),
        );
      const now = tunedIn($.props.state);
      const settled = $.evolve({ sent, owed: null, logged: now });
      if (!owed) return unsent ? settled : settled.run(...hold($.props, undefined));
      const still = rebased(logged, unsent ? mine : owed, now);
      return settled
        .evolve({ mine: still, unsent: true, acted: false })
        .run(
          ...hold($.props, { mine: still, logged: now }),
          ...(same(now, logged) ? [] : [Pause.make()]),
        );
    },
    LeftAlone: ($, { name, had }) =>
      set($, $.model, { ...only($.model.mine, (each) => each !== name), ...had }),
    PressedPreset: ($, { query, whole }) => {
      const { props, model } = $;
      if (props.readonly) return $;
      const sets = settingsOf(query, model.fields);
      // The maintainer's choice: pressing the preset that stands does nothing, as pressing
      // a sent answer does. Going back is Undo's alone, by its key and in the Leaf menu.
      if (holds(valuesOf(model.fields), sets)) return $;
      const settings = settingsWith(sets);
      const next = { ...model, tip: null, pictured: null };
      if (!whole) return set($, next, over(props, model, settings));
      const mine = { ...model.mine, ...settings };
      if (!props.state?.tune?.available) return set($, next, mine);
      // At once, or an Undo soon after would take back the act before it.
      return record($, { ...next, mine, acted: false }).run(
        ...hold(props, { mine, logged: model.logged }),
      );
    },
    // Keeps the choices' settings, named by what the user changed by hand, or stops
    // keeping the ones that stand.
    PressedKeep: ($) => {
      const { props, model } = $;
      if (!props.state?.keep?.available) return $;
      const values = valuesOf(model.fields);
      const old = keptIn(props.state, model.fields).find((each) =>
        holds(values, each.values),
      );
      const choices = valuesOf(model.fields.filter(({ sent }) => sent));
      const name = versionName(model.fields, choices, [], "a version");
      return $.run(
        RecordAction.make({
          verb: "keep",
          detail: { settings: old?.query ?? queryOf(choices), kept: !old },
          summary: `${old ? "Stopped keeping" : "Kept"} “${name}”`,
        }),
      );
    },
    AimedPreset: ($, { query, option }) =>
      $.evolve({ aimed: query, shown: true, near: option }),
    LeftPreset: ($, { query }) =>
      $.model.aimed === query ? $.evolve({ aimed: null, shown: false }) : $,
    StoppedAiming: ($) => $.evolve({ shown: false }),
    AimedOption: ($, { option }) => $.evolve({ near: option }),
    // A picture that a press keeps stays until Escape or a press elsewhere, though the
    // pointer crosses another ⓘ on its way. One put away stays so while the user is still
    // on its ⓘ.
    AimedInfo: ($, { tip, near }) => {
      const { held, tip: last } = $.model;
      if (last && held === "pinned") return $;
      if (!tip) return $.evolve({ tip, pictured: null, ...(near && { near }) });
      if (tip.option === last?.option && held === "away") return $;
      return $.evolve({ tip, held: "aimed", near });
    },
    // A press keeps the picture open, and a second on the same ⓘ closes it.
    PressedInfo: ($, { tip }) => {
      const { held, tip: last } = $.model;
      return tip.option === last?.option && held === "pinned"
        ? $.evolve({ held: "away" })
        : $.evolve({ tip, held: "pinned" });
    },
    // One a press kept may be far from the pointer, so it closes.
    PutAway: ($, { below }) => {
      const { tip, held } = $.model;
      if (!tip || !stands(held) || tip.turn >= below) return $;
      return held === "pinned"
        ? $.evolve({ tip: null, pictured: null })
        : $.evolve({ held: "away" });
    },
    Pictured: ($, { option }) =>
      $.evolve({ pictured: option, ...(option === null && { tip: null }) }),
    Checked: ($, { changing }) =>
      same(changing, $.model.changing) ? $ : $.evolve({ changing }),
    WasReset: ($, { form }) => {
      const { props, model } = $;
      const starts = Object.fromEntries(
        model.fields.flatMap((each) =>
          each.form === form ? [[each.name, each.start]] : [],
        ),
      );
      return set($, model, over(props, model, settingsWith(starts)));
    },
    Submitted: ($, { button: at, entered, spoken }) => {
      const { props, model } = $;
      if (!props.state?.choose?.available) return $;
      const { submits } = partsOf(props);
      const { sent, sender, matchesSubmitted } = submissionState(props, model, submits);
      // Enter in a field sends the answer the user gave again.
      const button = (entered && sender) || submits[at]!;
      if (matchesSubmitted && button === sender) return $;
      const { name } = button.attrs;
      const { says: said = "", value = "" } =
        model.buttons[submits.indexOf(button)] ?? {};
      const values = { ...sending(model), ...(name && { [name]: value }) };
      const says = { ...(name && { [name]: said }), ...spoken };
      const detail = {
        values,
        changed: model.fields.flatMap(({ name, start }) => {
          if (!(name in values)) return [];
          const value = values[name];
          // A start the page has moved since is no change of theirs.
          const theirs = !same(value, start) || model.mine[name]?.scripted === false;
          const last = sent && name in sent ? sent[name] : start;
          return theirs && !same(value, last) ? [name] : [];
        }),
        ...(Object.keys(says).length && { says }),
      };
      const summary = answerIn(model.fields, values, detail.changed, says) || said;
      return (model.unsent ? record($) : $).run(
        RecordAction.make({ verb: "choose", detail, summary }),
      );
    },
    // Leaf puts focus on the field that needs an answer, where the user aims at no option.
    HeldBack: ($, { held }) =>
      held
        ? $.evolve({ heldBack: held, near: null }).run(
            Announce.make({ words: held.says }),
          )
        : $.model.heldBack
          ? $.evolve({ heldBack: null })
          : $,
    SampleFocused: ($, { focused }) => $.evolve({ sampleFocused: focused }),
    PressedKey: ($, { button }) => $.run(PressForm.make({ button })),
    MeasuredDeck: ($, deck) => $.evolve({ deck }),
    Placed: ($, { place }) => $.evolve({ place }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make(
      "PlaygroundLog",
      [JSON.stringify(tunedIn(props.state)), Boolean(props.state?.tune?.available)],
      () => Stream.make(Message.ReadLog()),
    ),
    !props.readonly && model.unsent && leaving,
  ],
  view: (h, model) => {
    const { props } = h;
    const interactive = !props.readonly;
    const { submits, sent: sending, picks, drawn, settings, plain } = partsOf(props);
    const children = props.children ?? [];
    const controls = Object.hasOwn(props.attrs, "controls");
    const named = controls
      ? headed(children, sending)
      : new Map<SourceElement, string>();
    const laidOut = interactive && controls;
    const values = valuesOf(model.fields);
    const choose = props.state?.choose;
    const ready = Boolean(choose?.available);
    const { sent, sender, matchesSubmitted } = interactive
      ? submissionState(props, model, submits)
      : { sent: null, sender: undefined, matchesSubmitted: false };
    const marked = sent !== null && (matchesSubmitted || !settled(props));
    const delivered = Boolean(choose?.delivered);
    // From this mark the sheet draws each control, and a radio's label, as a press of the
    // preset aimed at would leave it.
    const aimed = model.shown ? settingsOf(model.aimed!, model.fields) : {};
    const then = { ...values, ...aimed };
    const wouldBe = (control: SourceElement) => {
      const { name = "", value = "on" } = control.attrs;
      if (!(name in aimed)) return undefined;
      const [was, will] = ["radio", "checkbox"].includes(attrOf(control, "type"))
        ? [holdsOption(values[name], value), holdsOption(then[name], value)]
        : [false, !same(then[name], values[name])];
      return was === will ? undefined : will ? "on" : "off";
    };

    const drawControl = (node: SourceElement) =>
      renderSource(h, node, {
        attrs: {
          ...(!interactive && { disabled: true }),
          "data-lf-playground-would": wouldBe(node),
        },
      });
    const drawSubmit = (node: SourceElement) =>
      renderSource(h, node, {
        attrs: {
          [SUBMIT_ATTR]: "",
          "aria-pressed": String(node === sender && matchesSubmitted),
          "aria-disabled": ready ? undefined : "true",
          ...(laidOut && { class: buttonFace("commit", node.attrs.class) }),
        },
      });
    // In Leaf's layout it wears Leaf's mark, with the author's words as its name.
    const drawReset = (node: SourceElement) => {
      const name = sourceText(node).trim() || "Reset";
      const button = asButton(
        renderSource(h, node, {
          attrs: {
            class: buttonFace("symbol", node.attrs.class),
            "aria-label": name,
          },
          children: symbolSvg(h, actionSymbol("reset"), "lf-action-symbol"),
        }),
      );
      return tooltip(h, button, { key: node.key, name });
    };
    // The style of an option or a preset: what it sets, over what the page starts on, and
    // under the author's own.
    const { properties: starts } = appearanceOf(
      model.fields,
      Object.fromEntries(model.fields.map(({ name, start }) => [name, start])),
    );
    const asPicked = (node: SourceElement, settings: Values) => {
      const { properties } = appearanceOf(model.fields, settings);
      const own = Object.entries({ ...starts, ...properties }).map(
        ([name, value]) => `${name}: ${value}; `,
      );
      return own.join("") + (node.attrs.style ?? "") || undefined;
    };
    const drawPreset = (node: SourceElement) => {
      const query = node.attrs.value ?? "";
      const aims = Message.AimedPreset({ query, option: node.key });
      const sets = settingsOf(query, model.fields);
      const keys = Object.keys(sets);
      const button = asButton(
        renderSource(h, node, {
          attrs: {
            // In a form, the browser leaves a button that names a command and no type idle.
            type: "button",
            style: asPicked(node, sets),
            ...(laidOut && { class: buttonFace("word", node.attrs.class) }),
            "aria-pressed": String(keys.length > 0 && holds(values, sets)),
          },
        }),
      );
      // A move aims, where an enter also comes as the page scrolls a preset under a pointer
      // at rest. WebKit sends a move then too, so there the scroll still aims.
      return button
        .on("pointermove", ({ pointerType }) =>
          pointerType === "touch" || model.aimed === query ? undefined : aims,
        )
        .on("pointerleave", Message.LeftPreset({ query }))
        .on("focus", ({ focusVisible }) => (focusVisible ? aims : undefined))
        .on("blur", Message.LeftPreset({ query }));
    };

    const kept = interactive ? keptIn(props.state, model.fields) : [];
    // On kept settings the button stops keeping them, so none carries a control of its own.
    const isKept = kept.some((each) => holds(values, each.values));
    const drawKeep = () =>
      laidOut &&
      model.fields.some(({ sent }) => sent) &&
      buttonView(
        h,
        "symbol",
        undefined,
        isKept ? "Stop keeping these settings" : "Keep these settings",
        { action: "keep" },
        (press) =>
          press.attr("data-lf-playground-keep", "").on("click", Message.PressedKeep()),
      );
    // The versions stand in one row by the buttons: the one the agent has, then the rest the
    // user keeps, each called by its values, and in full as they point at it. Pointing at one
    // shows nothing in the preview, which could change size and move the button from under
    // the pointer.
    const drawVersions = () => {
      const rest = marked ? kept.filter((each) => !holds(sent, each.values)) : kept;
      const all = [...(marked ? [sent] : []), ...rest.map((each) => each.values)];
      const button = (query: string, current: boolean, full: string, face?: string) =>
        h.button
          .key(query)
          .class(buttonFace("word", face))
          .attrs({
            type: "button",
            "aria-pressed": current ? "true" : "false",
            "aria-label": full,
          })
          .on("click", Message.PressedPreset({ query, whole: true }));
      const drawSent = () => {
        const { changed, says = {} } = choose?.detail ?? {};
        const spoken = Object.entries(says).flatMap(([name, text]) =>
          model.fields.some((field) => field.name === name) ? [] : [text],
        );
        const since = model.fields
          .filter((each) => each.sent && !each.disabled && each.name in sent!)
          .filter(({ name, value }) => !same(sent![name], value));
        const unsent = (say: typeof changeSaid) =>
          since.flatMap((each) => say(each)).join(", ") || "The latest changes";
        const name = `${delivered ? "Delivered" : "Sent"} to ${h.reads.agent}`;
        const detail = [
          answerIn(model.fields, sent!, changed, says),
          ...(matchesSubmitted ? [] : [`Not sent yet ${unsent(changeSaid)}`]),
        ];
        const face = button(
          queryOf(sent!),
          matchesSubmitted,
          [name, ...detail].join(" "),
          "lf-playground-sent",
        ).children(
          h.span.children(
            symbolSvg(h, delivered ? "delivered" : "sent", "lf-action-symbol"),
            h.em.children("Sent"),
            ` ${versionName(model.fields, sent!, all, spoken.join(" · "), says)}`,
          ),
          !matchesSubmitted &&
            h.span.children(h.em.children("Not sent yet"), ` ${unsent(shortSaid)}`),
        );
        return tooltip(h, face, { key: "sent", name, detail });
      };
      const drawKept = ({ query, values: own, number }: (typeof kept)[number]) => {
        const name = answerIn(model.fields, own);
        return tooltip(
          h,
          button(query, holds(values, own), name).children(
            versionName(model.fields, own, all, number),
          ),
          { key: query, name },
        );
      };
      return (
        all.length > 0 &&
        h.div
          .key("versions")
          .class("lf-playground-versions")
          .attrs({ role: "group", "aria-label": "Versions", "data-lf-gen": "1" })
          .children(marked && drawSent(), rest.map(drawKept))
      );
    };

    const versions = drawVersions();

    const selectedIn = (options: Options, held = values) =>
      options.findIndex(({ query }) => holds(held, settingsOf(query, model.fields)));
    const { tip, pictured, changing } = model;
    const setting = [...settings.keys()].find(({ key }) => key === tip?.setting);
    const option =
      setting && settings.get(setting)!.find(({ node }) => node.key === tip?.option);
    const pointed = option?.query ?? null;
    const nameOf = ({ node, small }: Options[number]) =>
      sourceText({ ...node, children: node.children.filter((each) => each !== small) })
        .replace(/\s+/g, " ")
        .trim();
    const drawPictures = () =>
      h.div
        .class("lf-ui lf-playground-pictures")
        .attr("data-lf-gen", "1")
        .attr("data-lf-runtime", "")
        .attr("aria-hidden", "true")
        .attr(
          "data-lf-playground-drawn",
          pointed && pictured === pointed && stands(model.held) ? "" : undefined,
        )
        .popover("manual", tip !== null)
        // The recorder passes over what has the class `rr-block`. A copy of the page isn't
        // the user's page, and one that runs Leaf's modules fails when read as it loads.
        .children(
          ["now", "then"].map((half) =>
            h.div
              .key(half)
              .children([
                h.small
                  .attr("data-lf-echo", "")
                  .children([half === "now" ? "Now" : option && nameOf(option)]),
                h.div.class("lf-playground-picture rr-block"),
              ]),
          ),
        );
    const drawInfo = (option: Options[number], of: SourceElement) => {
      const aim = () => ({
        setting: of.key,
        option: option.node.key,
        turn: nextTurn(),
      });
      // Pressing one takes focus from another, which ends no aim but its own.
      const leave = (near: string | null) =>
        option.node.key === tip?.option
          ? Message.AimedInfo({ tip: null, near })
          : undefined;
      return h.button
        .key(`${INFO}:${option.node.key}`)
        .class(buttonFace("symbol", INFO))
        .attrs({
          type: "button",
          "data-lf-offer": "button",
          "aria-label": `Preview ${nameOf(option)}`,
          "data-lf-playground-idle":
            changing!.includes(option.query) &&
            !holds(values, settingsOf(option.query, model.fields))
              ? undefined
              : "",
          ...(option.node.key === tip?.option && stands(model.held) && ofTooltip),
        })
        .children(symbolSvg(h, actionSymbol("preview"), "lf-action-symbol"))
        .on("pointerenter", ({ pointerType }) =>
          pointerType === "touch"
            ? undefined
            : Message.AimedInfo({ tip: aim(), near: null }),
        )
        .on("pointerleave", () => leave(option.node.key))
        .on("focus", ({ focusVisible }) =>
          focusVisible ? Message.AimedInfo({ tip: aim(), near: null }) : undefined,
        )
        .on("blur", () => leave(null))
        .on("click", () => Message.PressedInfo({ tip: aim() }));
    };
    // An option that says the pointer or the keys are on it, by the same rule.
    const drawOption = (node: SourceElement) => {
      const here = Message.AimedOption({ option: node.key });
      const points = () => (model.near === node.key ? undefined : here);
      const button = asButton(draw(node));
      // A preset's own move says this too, and a second handler would replace it.
      return (isPreset(node, props.id) ? button : button.on("pointermove", points))
        .on("pointerdown", points)
        .on("focusin", here)
        .on("focusout", () => (model.near === node.key ? AWAY : undefined));
    };
    // One line under a setting, with the words of the option the user aims at, or else of
    // the one that is selected, or that the preset aimed at would select. Each option's
    // words take the same place, so the line stands as tall as the longest and moves
    // nothing as it changes.
    const drawWords = (options: Options) => {
      const keys = options.map(({ node }) => node.key);
      const shown =
        [model.near, tip?.option].find((key) => key && keys.includes(key)) ??
        options[selectedIn(options, then)]?.node.key;
      const worded = options.filter(({ small }) => small);
      return (
        worded.length > 0 &&
        h.p
          .key("words")
          .class("lf-playground-words")
          .attrs({ "aria-hidden": "true", "data-lf-gen": "1" })
          .children(
            worded.map(({ node, small }) =>
              h.span
                .key(node.key)
                .attr("data-lf-playground-shown", node.key === shown ? "" : undefined)
                .children(renderInline(h, sourceInline(small!))),
            ),
          )
      );
    };

    // The form that sticks and, where it is alone, the preview are what Leaf scrolls.
    const blocks = children.filter(
      (node): node is SourceElement =>
        typeof node !== "string" && !("hidden" in node.attrs),
    );
    const previews = blocks.filter(({ tag }) => tag !== "form");
    const deck = laidOut ? blocks.find(({ tag }) => tag === "form") : undefined;
    const scrolls = (node: SourceElement) =>
      !laidOut || !blocks.includes(node)
        ? undefined
        : node === deck
          ? "controls"
          : previews.length === 1 && node === previews[0]
            ? "preview"
            : undefined;
    const seated =
      deck?.children.find(
        (node) => typeof node !== "string" && node.tag === "footer",
      ) ?? deck;
    const draw = (node: SourceNode): ReturnType<typeof renderSource<Msg>> => {
      if (typeof node === "string") return renderSource(h, node);
      const radio = picks.get(node);
      const attrs = {
        ...(radio && {
          style: asPicked(node, { [radio.attrs.name!]: radio.attrs.value ?? "on" }),
          "data-lf-playground-would": wouldBe(radio),
        }),
        "data-lf-scroll": scrolls(node),
        "data-lf-playground-aimed-at": node === setting ? "" : undefined,
        ...(named.has(node) && { "aria-label": named.get(node) }),
      };
      if (!drawn.has(node)) return renderSource(h, node, { attrs });
      if (submits.includes(node) && interactive) return drawSubmit(node);
      if (laidOut && node.tag === "button" && attrOf(node, "type") === "reset")
        return drawReset(node);
      if (isPreset(node, props.id) && interactive) return drawPreset(node);
      if (isControl(node)) return drawControl(node);
      if (node.tag === "button")
        return renderSource(h, node, { attrs: interactive ? {} : { disabled: true } });
      const own = (laidOut && settings.get(node)) || [];
      // The versions stand after the buttons beside the one that sends.
      const sends = interactive && node.children.includes(submits.at(-1)!);
      const last = node.children.findLast(
        (each) =>
          sends &&
          typeof each !== "string" &&
          (each.tag === "button" || submits.includes(each)),
      );
      const under = sends && versions && model.place.under;
      const infos = plain.has(node) && changing !== null;
      const box = renderSource(h, node, {
        attrs: {
          ...attrs,
          "data-lf-playground-worded": own.some(({ small }) => small) ? "" : undefined,
          ...(under && {
            "data-lf-playground-under": "",
            style: `${node.attrs.style ?? ""}; --lf-playground-was: ${under[0]}px; padding-block-end: ${under[1]}px`,
          }),
        },
        children: [
          ...node.children.flatMap((each) => {
            if (typeof each === "string") return [each];
            const drawn = each === last ? [draw(each), drawKeep()] : null;
            if (sends && each.key === model.place.before)
              return [versions, ...(drawn ?? [draw(each)])];
            if (drawn) return [...drawn, !model.place.before && versions];
            const option = own.find((one) => one.node === each);
            if (!option) return [draw(each)];
            return [drawOption(each), ...(infos ? [drawInfo(option, node)] : [])];
          }),
          own.length > 0 && drawWords(own),
          node === seated && renderSource(h, SEAT),
        ],
      });
      if (!own.length) return box;
      return asButton(box).on("pointerleave", AWAY);
    };

    const { attributes, properties } = appearanceOf(model.fields, then);

    // Each submit button answers the playground's question by its digit in the form's
    // order. The digit works round the playground too where the user would send nothing
    // from there that they haven't seen: answers whose form starts empty, and actions with no fields. It offers
    // all of them or none, so their digits stay in one order.
    const own = model.fields.filter((field) => field.sent);
    const empty =
      !model.needs &&
      own.every(({ start }) => !words(start === false ? null : start).trim());
    const offered = submits.every(({ attrs }) => (attrs.name ? empty : !own.length));
    const titles = submits.map((node, button) => ({
      title: model.buttons[button]?.says ?? sourceText(node).trim(),
    }));
    const digits = answerDigits(titles);
    const rows: RenderedRow<Msg>[] = titles.map(
      ({ title }, button): RenderedRow<Msg> => {
        return {
          id: button ? `playground.choose-${button + 1}` : "playground.choose",
          ...(offered
            ? { answer: true }
            : { keys: digits[button] ? [digits[button]] : [] }),
          title,
          when: ready && !model.buttons[button]?.shut,
          message: Message.PressedKey({ button }),
        };
      },
    );
    if (submits.length)
      rows.push({
        id: "playground.reset",
        keys: ["Alt+0"],
        title: "Reset",
        message: Message.PressedKey({ button: null }),
      });

    const { mine, acted, seen, sampleFocused } = model;
    const args = {
      interactive,
      options: laidOut
        ? [...plain].flatMap((node) => settings.get(node)!.map(({ query }) => query))
        : [],
      children,
      mine,
      acted,
      seen,
      sampleFocused,
      pointed,
      aimed,
    };
    return renderHost(h, (root) => {
      const box = root
        .ref(Root)
        .attrs({
          ...attributes,
          "data-lf-playground-chosen": matchesSubmitted
            ? JSON.stringify(sent)
            : undefined,
        })
        .style({
          ...properties,
          ...(model.deck !== null && {
            "--lf-playground-at": `${model.deck.at}px`,
            "--lf-playground-deck": `${model.deck.height}px`,
            "--lf-playground-foot-height": `${model.deck.foot}px`,
          }),
          ...(versions &&
            model.place.held !== null && { "--lf-playground-held": model.place.held }),
        })
        .onMount(Form(args));
      return box.children(
        withKeys(h, { title: "In a playground", rows, at: "host" }, () =>
          SampleHost(h, {
            props: { appearance: { attributes, properties } },
            onEmit: (message) => message,
            view: () =>
              contents(h, [
                ...children.map(draw),
                changing !== null && drawPictures(),
                model.heldBack &&
                  placedTip(h, {
                    at: model.heldBack.at,
                    // Above, as tooltips stand: the settings there are answered, where
                    // beside or under it is one that may need an answer too.
                    name: model.heldBack.says,
                    dismissed: Message.HeldBack({ held: null }),
                  }),
              ]),
          }),
        ),
      );
    });
  },
});

/** The value `held` of a field, in the page's words. */
const valueSaid = ({ says }: Field, held: Json | undefined) =>
  [held ?? ""]
    .flat()
    .map((each) => says?.options[words(each)] ?? words(each))
    .filter(Boolean)
    .join(", ");

/** A setting and its value, as the page would put them. */
const settingSaid = (name: string, value: string) =>
  name.includes(SLOT)
    ? name.replace(SLOT, value)
    : [name, value || "none"].filter(Boolean).join(": ");

/** A field by itself, holding `value`: one box of several says only whether it is on. */
const changeSaid = (field: Field, value = field.value, said?: string) => {
  const { kind, says } = field;
  if (!says) return [];
  const box = kind === "box" && says.options.false === "" && says.options.true;
  return box
    ? settingSaid(box, value ? "on" : "off")
    : settingSaid(says.name, said ?? valueSaid(field, value));
};
/** The same, by its value alone where that says enough: words with no run of four letters,
 *  such as a number, On or No, keep their setting's name. */
const shortSaid: typeof changeSaid = (field, value = field.value, said) => {
  const words = said ?? valueSaid(field, value);
  return field.says && /\p{L}{4}/u.test(words) ? words : changeSaid(field, value, said);
};
/** What a version that holds `values` is called: what the page doesn't start on, so that no
 *  two are called the same, first what it doesn't share with `all` the versions, as a long
 *  name is cut. `hidden` stands for what only a hidden field holds, which has no words on
 *  the page. */
const versionName = (
  fields: readonly Field[],
  values: Values,
  all: readonly Values[],
  hidden: string,
  says: Readonly<Record<string, string>> = {},
) => {
  const own = fields.filter(
    ({ name, sent, start }) => sent && name in values && !same(values[name], start),
  );
  const shared = ({ name }: Field) =>
    Number(all.every((each) => same(each[name], values[name])));
  const words = own
    .toSorted((a, b) => shared(a) - shared(b))
    .flatMap((field) => shortSaid(field, values[field.name]!, says[field.name]));
  return words.join(", ") || (own.length ? hidden : "As first shown");
};

/** What is sent, in the page's words: those sent with it, then each setting, first the
 *  ones it changed. */
const answerIn = (
  fields: readonly Field[],
  values: Values,
  changed: readonly string[] = [],
  says: Readonly<Record<string, string>> = {},
) => {
  const own = fields.filter((field) => field.says && field.name in values);
  const settings = [...Map.groupBy(own, (field) => field.says!.name)].map(
    ([name, all]) => {
      const value = all
        .map((field) => says[field.name] ?? valueSaid(field, values[field.name]))
        .filter(Boolean)
        .join(", ");
      const moved = all.some((field) => changed.includes(field.name));
      // One the page started empty says nothing until the user fills it.
      return { moved, text: value || moved ? settingSaid(name, value) : "" };
    },
  );
  return [
    ...Object.entries(says).map(([name, text]) =>
      fields.some((field) => field.name === name) ? "" : text,
    ),
    ...settings
      .toSorted((a, b) => Number(b.moved) - Number(a.moved))
      .map(({ text }) => text),
  ]
    .filter(Boolean)
    .join(" · ");
};

const leaving = Subscription.make(
  "PlaygroundLeave",
  Stream.suspend(() =>
    Stream.merge(
      Stream.fromEventListener(window, "pagehide"),
      Stream.fromEventListener(document, "visibilitychange").pipe(
        Stream.filter(() => document.visibilityState === "hidden"),
      ),
    ).pipe(Stream.map(() => Message.Paused())),
  ),
);

export default Playground satisfies WidgetComponent;
