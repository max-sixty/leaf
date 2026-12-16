/* lf-options: an obligation the user answers. The theme draws both of its forms and
 * this module makes them answerable — without it the markup still reads as a decision,
 * and nothing here is load-bearing on the look.
 *
 * Which form a group takes is a fact about its options, decided in CSS and never here:
 * an option with a `label` argues its own case and is a card on a row of its own, and a
 * group whose options are bare labels is an obligation *about* the page, drawn as
 * compact rows. A card's `label` is its name and nothing draws it: the card shows the
 * title its author writes in it, as a group shows the heading written in it.
 *
 * How it is drawn (single-tree Effect UI):
 * - The group draws its own `<lf-options>`, which holds the settled row, every authored
 *   child from `props.children` directly, as the author wrote it, then the add field and
 *   Done. `OptionItem` (`option-face.ts`) draws each authored `<lf-option>` with
 *   `selected`, `hidden="until-found"`, key badge, mark (`OptionMark`), and § reference,
 *   and user-added options (`AddedOptionItem`) follow the authored ones.
 * - `choice` output is reported to `WidgetOutput` (which `Seat` publishes to `Output`),
 *   and `settledOpen` is kept in `Kept`.
 * - `ShowChoice`, the Mount on `<lf-options>`, hears there what its view's handlers
 *   can't: a click on an option's body, which `aimedAt` tells from one on something
 *   working inside it, the invoker command `--choose`, which Effect UI's events don't
 *   carry, and `beforematch` on a collapsed option. It holds nothing: a click picks
 *   where the option's mark is a live checkbox, the one the view draws while the group
 *   takes picks, and `update` decides the rest. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  aimedAt,
  comparisonChanges,
  focusDestination,
  named,
  nameOf,
  phrasing,
  readObligations,
  scrollIntoView,
  sourceById,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  Kept,
  RecordAction,
  type SourceElement,
  type SourceNode,
  sourceText,
  TakeBack,
  type WidgetKeys,
  WidgetOutput,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import {
  inlineFromHtml,
  inlineFromSource,
  inlineText,
  prependInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { renderedWords } from "/runtime/lib/markdown.js";
import { labelWords } from "/runtime/lib/words.js";
import { Choice } from "./choice-schema.js";
import { FilterReport, FilterShare } from "./filter-share.js";
import { AnotherOption, addedWordsHtml } from "./lf-options-addition.js";
import {
  AddedOptionItem,
  KeyBadge,
  markOf,
  markWalk,
  OptionItem,
  SECTION,
  type Face,
} from "./option-face.js";
import { SettledRow } from "./lf-options-settled.js";

// The offer, and how many of the group it takes.
const OPEN = { one: "choose one", any: "choose any" };
const SELECTED = "selected";

function choiceIds(value: unknown): readonly string[] {
  if (!Array.isArray(value))
    throw new Error("An option choice must contain option ids");
  const ids: unknown[] = value;
  if (!ids.every((id): id is string => typeof id === "string"))
    throw new Error("An option choice must contain string ids");
  return ids;
}

function additions(state: WidgetState | undefined): { id: string; text: string }[] {
  const added = state?.add;
  if (!added) return [];
  if (!("units" in added)) throw new Error("Added options require their unit records");
  return Object.entries(added.units).map(([id, record]) => {
    const text = record.detail.text;
    if (typeof text !== "string")
      throw new Error("An added option must contain Markdown text");
    return { id, text };
  });
}

function isAnswered(state: WidgetState | undefined): boolean {
  const answer = state?.answer;
  return Boolean(answer && "action" in answer && answer.action);
}

const available = (
  state: WidgetState | undefined,
  verb: "choose" | "answer" | "add",
): boolean => Boolean(state?.[verb]?.available);

const doneAvailable = (state: WidgetState | undefined): boolean => {
  const answer = state?.answer;
  return answer && "action" in answer && answer.action
    ? Boolean(answer.undoable)
    : Boolean(answer?.available);
};

// The words an option the user added shows (`addedWordsHtml`), which name it.
const addedWords = (text: string) => renderedWords(addedWordsHtml(text)).trim();

const isSourceOption = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" &&
  node.tag === "lf-option" &&
  !Object.hasOwn(node.attrs, "data-lf-added");

const authoredOptionsOf = (
  children: readonly SourceNode[] | undefined,
): SourceElement[] => (children ?? []).filter(isSourceOption);

const optionLabel = (get: Parameters<typeof named>[0], option: SourceElement): string =>
  option.attrs.label?.trim() || named(get, option);

// A card's leading strong is its visible title, which can differ from its
// label. Only the first paragraph or run of prose after it travels with the
// choice. Leave side notes, drawings and later blocks on the card.
function choiceDescription(option: SourceElement | undefined): string {
  if (!option?.attrs.label) return "";
  let titled = false;
  let words = "";
  for (const node of option.children) {
    if (typeof node === "string") {
      if (!titled && node.trim()) return "";
      words += node;
    } else if (node.tag === "small") continue;
    else if (!titled) {
      if (node.tag !== "strong") return "";
      titled = true;
    } else if (node.tag === "p" && !words.trim()) return labelWords(sourceText(node));
    else if (node.ns || !phrasing(node)) break;
    else words += sourceText(node);
  }
  return labelWords(words);
}

const optionValue = (option: SourceElement): string =>
  option.attrs.value || option.attrs.id || "";

const isBlockNode = (node: SourceElement) => !phrasing(node);

const NAMING_HEADING_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "caption",
  "figcaption",
  "summary",
]);

function namingInlineOf(block: SourceElement, plain: string): Inline {
  const tryNode = (node: SourceElement | undefined): Inline | null => {
    if (!node) return null;
    const inline = inlineFromSource(node, { named: true, isBlock: isBlockNode });
    return inlineText(inline) === plain ? inline : null;
  };
  if (NAMING_HEADING_TAGS.has(block.tag)) return tryNode(block) ?? plain;
  for (const child of block.children) {
    if (typeof child === "string") {
      if (child.trim()) break;
      continue;
    }
    if (NAMING_HEADING_TAGS.has(child.tag)) return tryNode(child) ?? plain;
    if (child.tag === "hgroup") {
      const heading = child.children.find(
        (c): c is SourceElement =>
          typeof c !== "string" && NAMING_HEADING_TAGS.has(c.tag),
      );
      return tryNode(heading) ?? plain;
    }
    if (block.tag === "figure" || block.tag === "table" || block.tag === "details")
      continue;
    break;
  }
  return tryNode(block) ?? plain;
}

type GroupRef = Readonly<{ target: string; text: Inline }>;
type GroupFacts = Readonly<{
  asking: boolean;
  changes: number;
  refs: Readonly<Record<string, GroupRef>>;
  labels: Readonly<Record<string, Inline>>;
}>;

// Narrow boolean projection of whether the page currently asks this group's question, so
// answering an unrelated obligation stops propagating at `boolean === boolean`.
const askingAtom = Atom.family((id: string) =>
  Atom.make((get): boolean => {
    const record = readObligations(get).byId.get(`widget:${id}`);
    return record !== undefined && record.state !== "done";
  }),
);

/** What a group's page facts read: its id, whether it is `settled`, whether its
 *  single-choice obligation may be open (`checkAsking`), the distinct `for` targets its
 *  options point at, and its children when any option omits an explicit `label`. */
type FactsKey = Readonly<{
  id: string;
  settled: boolean;
  checkAsking: boolean;
  targets: readonly string[];
  children: readonly SourceNode[] | undefined;
}>;

const pageFactsOf = Atom.family((key: FactsKey) =>
  Atom.make((get): GroupFacts => {
    const asking = key.checkAsking && key.id ? get(askingAtom(key.id)) : false;
    const changes = key.settled && key.id ? comparisonChanges(get, key.id).length : 0;
    const refs: Record<string, GroupRef> = {};
    for (const target of key.targets) {
      if (!target || refs[target]) continue;
      const block = sourceById(get, target) as SourceElement | undefined;
      const plain = nameOf(get, block);
      const label: Inline =
        plain && block
          ? namingInlineOf(block, plain)
          : plain || addressableWord(block) || target;
      refs[target] = {
        target,
        text: prependInline("§ ", label),
      };
    }
    const labels: Record<string, Inline> = {};
    if (key.children) {
      for (const option of authoredOptionsOf(key.children)) {
        const id = option.attrs.id ?? "";
        if (id && !option.attrs.label?.trim()) {
          const plain = named(get, option);
          const inline = inlineFromSource(option, {
            named: true,
            isBlock: isBlockNode,
          });
          labels[id] = inlineText(inline) === plain ? inline : plain;
        }
      }
    }
    return { asking, changes, refs, labels };
  }).pipe(Atom.withEquality(Equal.equals)),
);

// A group subscribes only to the page facts its key actually reads, and structural
// equality keeps unchanged projections from re-rendering the group.
export const GroupPageFacts = UiAtom.family(pageFactsOf, { name: "Options.pageFacts" });

const OptionsProps = Schema.Struct({
  ...widgetProps,
});
type OptionsProps = typeof OptionsProps.Type;

const OptionsModel = Schema.Struct({
  // Whether a settled group stands open, persisted in `Kept`.
  open: Schema.Boolean,
  // The user's own last pick in this tab, remembered beside an in-progress Add draft.
  chose: Schema.NullOr(Schema.Array(Schema.String)),
  numbered: Schema.Array(Schema.String),
});

const OptionsMessage = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
  Walked: { binding: Schema.String },
  Asked: { value: Schema.String, words: Schema.String },
  ReachedAnother: {},
  Numbered: { ids: Schema.Array(Schema.String) },
  PressedDone: {},
  ToggledSettled: {},
  Revealed: {},
});
type OptionsMessage = typeof OptionsMessage.Type;

type GroupConfig = Readonly<{
  id: string;
  multiple: boolean;
  settled: boolean;
  choosable: boolean;
  offered: boolean;
  card: boolean;
  authored: readonly SourceElement[];
  forTargets: readonly string[];
}>;

const groupConfig = (props: OptionsProps): GroupConfig => {
  const attrs = props.attrs ?? {};
  const id = props.id ?? attrs.id ?? "";
  const authored = authoredOptionsOf(props.children);
  const choosable = !props.exhibit;
  const settled = Object.hasOwn(attrs, "settled");
  const forSet = new Set(authored.map((option) => option.attrs.for ?? null));
  const forTargets =
    forSet.size > 1
      ? [...forSet].filter((target): target is string => Boolean(target))
      : [];
  return {
    id,
    multiple: Object.hasOwn(attrs, "multiple"),
    settled,
    choosable,
    offered: choosable && props.surface === "page" && !Object.hasOwn(attrs, "closed"),
    card: authored.some((option) => Object.hasOwn(option.attrs, "label")),
    authored,
    forTargets,
  };
};

const factsKeyFor = (props: OptionsProps): FactsKey => {
  const { id, settled, multiple, choosable, authored, forTargets } = groupConfig(props);
  const hasBare = authored.some((option) => !option.attrs.label?.trim());
  return {
    id,
    settled,
    checkAsking: choosable && !multiple && Boolean(id),
    targets: forTargets,
    children: hasBare ? props.children : undefined,
  };
};

type OptionEntry = Readonly<{
  id: string;
  label: string;
  labelInline: Inline;
  name: string;
  value: string;
  recommended: boolean;
  selected: boolean;
  ref: GroupRef | null;
}>;

const allOptions = (
  props: OptionsProps,
  facts: Pick<GroupFacts, "refs" | "labels">,
): OptionEntry[] => {
  const { authored } = groupConfig(props);
  const authoredEntries: OptionEntry[] = authored.map((option) => {
    const id = option.attrs.id ?? "";
    const labelInline: Inline = option.attrs.label?.trim() || facts.labels[id] || "";
    const text = inlineText(labelInline);
    const target = option.attrs.for;
    return {
      id,
      label: text,
      labelInline,
      name: text || id,
      value: optionValue(option),
      recommended: Object.hasOwn(option.attrs, "recommended"),
      selected: Object.hasOwn(option.attrs, "selected"),
      ref: target ? (facts.refs[target] ?? null) : null,
    };
  });
  const addedEntries: OptionEntry[] = additions(props.state)
    .filter(({ id }) => !authoredEntries.some((o) => o.id === id))
    .map(({ id, text }) => {
      const labelInline = inlineFromHtml(addedWordsHtml(text));
      const words = addedWords(text);
      return {
        id,
        label: words,
        labelInline: labelInline || words,
        name: words || id,
        value: id,
        recommended: false,
        selected: false,
        ref: null,
      };
    });
  return [...authoredEntries, ...addedEntries];
};

const pickedIds = (props: OptionsProps, options: readonly OptionEntry[]): string[] => [
  ...choiceIds(
    props.state?.choose?.detail?.value ??
      options.filter((option) => option.selected).map((option) => option.id),
  ),
];

const choiceOutput = (
  options: readonly OptionEntry[],
  picked: Set<string>,
  choosing: boolean,
) => {
  const [only, other] = new Set(
    options.filter((option) => picked.has(option.id)).map((option) => option.value),
  );
  return {
    value: other === undefined ? (only ?? "") : "",
    options: options.map((option) => ({ value: option.value, label: option.name })),
    disabled: !choosing,
  };
};

const EMPTY_FILTER_REPORT: FilterReport = Object.freeze([]);

const optionsFilterReport = (
  props: OptionsProps,
  options: readonly OptionEntry[],
  picked: ReadonlySet<string>,
): FilterReport => {
  const { authored } = groupConfig(props);
  const authoredById = new Map(authored.map((o) => [o.attrs.id ?? "", o]));
  const groupData: Record<string, string> = {};
  for (const [k, v] of Object.entries(props.attrs ?? {})) {
    if (k.startsWith("data-")) groupData[k] = v;
  }
  return options.map((option) => {
    const node = authoredById.get(option.id);
    const attrs: Record<string, string> = { ...groupData };
    if (node) {
      for (const [k, v] of Object.entries(node.attrs)) {
        if (k.startsWith("data-")) attrs[k] = v;
      }
    }
    return {
      key: node ? node.key : `added:${option.id}`,
      selected: picked.has(option.id),
      attrs,
      text: node ? `${option.name} ${sourceText(node)}` : option.name,
    };
  });
};

// Logic-only child reporting reactive `choice` output and `FilterShare` items derived
// from `GroupPageFacts`, avoiding direct atom reads inside `reads.*.report`.
const OptionsReport = Component.define({
  name: "OptionsReport",
  props: Schema.Struct({
    choice: Choice,
    filter: Schema.optional(FilterReport),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (_model, props) => ({ choice: props.choice }),
    },
    filter: {
      provider: FilterShare,
      optional: true,
      report: (_model, props) => props.filter ?? EMPTY_FILTER_REPORT,
    },
  },
}).logic({ init: () => null, update: {} });

const identitiesOf = (config: GroupConfig, optionIds: readonly string[]) =>
  config.choosable
    ? [
        ...optionIds.map((id) => `choose:${id}`),
        ...(config.offered ? ["write"] : []),
        ...(config.multiple ? ["done"] : []),
      ]
    : [];

// The identities a group numbers, in its options' order, its own then the user's,
// read from ids alone.
const identitiesFor = (props: OptionsProps) => {
  const config = groupConfig(props);
  const authored = config.authored.map((option) => option.attrs.id ?? "");
  const added = additions(props.state)
    .map(({ id }) => id)
    .filter((id) => !authored.includes(id));
  return identitiesOf(config, [...authored, ...added]);
};

const AnotherForm = Html.ref("Options.another", "form");
const OptionsRoot = Renderer.ref<HTMLElement>("Options.root");

export const ReachAnother = Command.make("ReachAnother", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const form = Option.getOrNull(yield* refs.lookup(AnotherForm));
    const field = form?.querySelector<HTMLElement>("leaf-text");
    if (!field) return;
    focusDestination(field, "move");
    scrollIntoView(field, { block: "nearest" });
  }),
);

// From a mark, the arrows walk the group's marks in its options' order.
const WalkMarks = Command.make(
  "WalkOptionMarks",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const group = Option.getOrNull(yield* refs.lookup(OptionsRoot));
      if (group) markWalk(group)(binding);
    }),
);

// The group's keys: its answers, each option, another option and Done, which On Me
// draws as answer buttons and whose digits 1–9 answer the group wherever the user is in
// it (effect-widget.js, `withKeys`, `decision`). Each mark and digit stands in its
// option's own view, and the add field, Done and their digits in the group's.
const groupKeys = (
  config: GroupConfig,
  state: WidgetState | undefined,
  identities: readonly string[],
  faces: readonly DrawnOption[],
  picked: ReadonlySet<string>,
): DrawnKeys<OptionsMessage> => {
  const { offered, multiple, choosable } = config;
  const numbers = new Map(identities.map((identity, index) => [identity, index + 1]));
  const digit = (identity: string) => {
    const number = numbers.get(identity) ?? 0;
    return number > 0 && number <= 9 ? [String(number)] : [];
  };
  const choosing = available(state, "choose");
  if (!choosable) return { title: SECTION, rows: [] };
  return {
    title: SECTION,
    rows: [
      ...faces.map(({ id: optId, title, description, recommended, filteredOut }) => ({
        id: `option.choose-${optId}`,
        contextKeys: digit(`choose:${optId}`),
        decision: true,
        title,
        description,
        recommended,
        chosen: picked.has(optId),
        when: choosing && !filteredOut,
        message: OptionsMessage.Picked({ id: optId }),
      })),
      ...(offered
        ? [
            {
              id: "option.write",
              contextKeys: digit("write"),
              decision: true,
              title: "Another option",
              when: choosing,
              message: OptionsMessage.ReachedAnother(),
            },
          ]
        : []),
      ...(multiple
        ? [
            {
              id: "option.done",
              contextKeys: digit("done"),
              decision: true,
              commits: true,
              chosen: isAnswered(state),
              title: "Done",
              description: isAnswered(state)
                ? "Take back Done and keep choosing"
                : "Finish choosing options",
              when: doneAvailable(state),
              message: OptionsMessage.PressedDone(),
            },
          ]
        : []),
    ],
  };
};

const choose = (next: string[], says: string) =>
  RecordAction.make({ verb: "choose", detail: { value: next }, says }).pipe(
    Command.asNoop,
  );

interface DrawnOption {
  readonly description: string;
  readonly id: string;
  readonly title: string;
  readonly recommended: boolean;
  readonly filteredOut: boolean;
  readonly face: Face;
}

const renderGroupChildren = (
  h: Html.H<OptionsMessage>,
  keys: WidgetKeys,
  children: readonly SourceNode[],
  added: readonly { id: string; text: string }[],
  groupId: string,
  offered: boolean,
  faceById: ReadonlyMap<string, Face>,
  collapsed: boolean,
  visibleKeys: ReadonlySet<string> | null,
) => [
  ...children.map((child) => {
    if (isSourceOption(child)) {
      const face = faceById.get(child.attrs.id ?? "");
      if (face)
        return OptionItem(h, {
          keys,
          pick: (id) => OptionsMessage.Picked({ id }),
          walk: (binding) => OptionsMessage.Walked({ binding }),
          node: child,
          groupId,
          offered,
          face,
          collapsed,
          filteredOut: visibleKeys !== null && !visibleKeys.has(child.key),
        });
    }
    return drawSource(h, child);
  }),
  ...added.flatMap(({ id, text }) => {
    const face = faceById.get(id);
    if (!face) return [];
    return [
      AddedOptionItem(h, {
        keys,
        pick: (option) => OptionsMessage.Picked({ id: option }),
        walk: (binding) => OptionsMessage.Walked({ binding }),
        id,
        wordsHtml: addedWordsHtml(text),
        groupId,
        offered,
        face,
        collapsed,
        filteredOut: visibleKeys !== null && !visibleKeys.has(`added:${id}`),
      }),
    ];
  }),
];

export const Options = Html.component({
  name: "Options",
  props: OptionsProps,
  model: OptionsModel,
  message: OptionsMessage,
  reads: {
    facts: {
      provider: GroupPageFacts,
      select: (_model, props) => factsKeyFor(props),
    },
    filter: {
      provider: FilterShare,
      optional: true,
    },
  },
}).make({
  init: ($) => ({
    open: $.props.kept?.settledOpen === true,
    chose: null,
    numbered: identitiesFor($.props),
  }),
  // Each option keeps the number it was first drawn with, so one the user adds after
  // another is taken back takes a new number rather than the old one's.
  onPropsChange: (props) => OptionsMessage.Numbered({ ids: identitiesFor(props) }),
  update: {
    ReachedAnother: ($) =>
      available($.props.state, "choose")
        ? $.run(ReachAnother.make().pipe(Command.asNoop))
        : $.model,
    Numbered: ($, { ids }) => {
      const fresh = ids.filter((id) => !$.model.numbered.includes(id));
      return fresh.length
        ? $.evolve({ numbered: [...$.model.numbered, ...fresh] })
        : $.model;
    },
    Picked: ($, { id }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state, "choose")) return $.model;
      const options = allOptions($.props, $.reads.facts);
      const option = options.find((o) => o.id === id);
      if (!option) return $.model;
      const was = pickedIds($.props, options);
      const next = config.multiple ? was.filter((picked) => picked !== id) : [];
      // While a single choice's question is asked, a press on the pick it shows answers
      // with that pick rather than taking it back: a version that asks again keeps the
      // user's pick, as an authored default is shown picked.
      const dropped = was.includes(id) && (config.multiple || !$.reads.facts.asking);
      if (!dropped) next.push(id);
      const says = !next.length
        ? "Cleared selection"
        : dropped
          ? `Dropped “${option.name}”`
          : `Chose “${option.name}”`;
      return $.evolve({ chose: next }).run(choose(next, says));
    },
    Walked: ($, { binding }) => $.run(WalkMarks.make({ binding }).pipe(Command.asNoop)),
    // `--choose`: the pick of the one option carrying `value`, or the empty pick. A
    // value two options carry doesn't say which the user picks, so it picks nothing.
    Asked: ($, { value, words }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state, "choose")) return $.model;
      const ids = allOptions($.props, $.reads.facts)
        .filter((option) => option.value === value)
        .map((option) => option.id);
      return ids.length === (value ? 1 : 0) ? $.run(choose(ids, words)) : $.model;
    },
    PressedDone: ($) => {
      const state = $.props.state;
      if (!doneAvailable(state)) return $.model;
      return isAnswered(state)
        ? $.run(TakeBack.make({ verb: "answer" }).pipe(Command.asNoop))
        : $.run(
            RecordAction.make({
              verb: "answer",
              detail: {},
              says: "Marked answered",
            }).pipe(Command.asNoop),
          );
    },
    ToggledSettled: ($) => {
      const open = !$.model.open;
      const id = groupConfig($.props).id;
      return $.evolve({ open }).run(
        Kept.set({ id, name: "settledOpen", scope: $.props.scope }, open),
      );
    },
    // Find in page reaching a settled group's collapsed option opens the group.
    Revealed: ($) => {
      if ($.model.open || !groupConfig($.props).settled) return $.model;
      const id = groupConfig($.props).id;
      return $.evolve({ open: true }).run(
        Kept.set({ id, name: "settledOpen", scope: $.props.scope }, true),
      );
    },
  },
  view: (h, model) => {
    const props = h.props;
    const config = groupConfig(props);
    const { state } = props;
    const {
      id: groupId,
      multiple,
      settled,
      choosable,
      offered,
      card,
      authored,
    } = config;
    const { changes } = h.reads.facts;
    const filter = h.reads.filter;
    const visibleKeys =
      filter !== null && filter !== undefined ? new Set(filter) : null;
    const authoredById = new Map(authored.map((o) => [o.attrs.id ?? "", o]));
    const options = allOptions(props, h.reads.facts);
    const picked = new Set(pickedIds(props, options));
    const { open } = model;
    const collapsed = settled && !open;
    const answered = isAnswered(state);
    const canChoose = available(state, "choose");
    const canAdd = available(state, "add");
    const form = card ? "card" : "row";
    const faces: DrawnOption[] = options.map((option, index) => {
      const checked = picked.has(option.id);
      const word = checked ? SELECTED : OPEN[multiple ? "any" : "one"];
      const node = authoredById.get(option.id);
      const key = node?.key ?? `added:${option.id}`;
      return {
        id: option.id,
        title: option.name,
        description: choiceDescription(node),
        recommended: option.recommended,
        filteredOut: visibleKeys !== null && !visibleKeys.has(key),
        face: {
          mark: choosable ? "press" : checked ? "image" : "none",
          checked,
          word,
          name: choosable
            ? `${word}: ${option.name}, ${index + 1} of ${options.length}`
            : `${SELECTED}: ${option.name}`,
          available: canChoose,
          ref: option.ref,
          form,
          settled,
        },
      };
    });
    const faceById = new Map(faces.map((entry) => [entry.id, entry.face]));
    const added = additions(state);
    const authoredIds = authored.map((option) => option.attrs.id ?? "").filter(Boolean);

    return drawRoot(h, (root) =>
      root
        .ref(OptionsRoot)
        .onMount(ShowChoice({}))
        .children(
          OptionsReport(h, {
            key: "report",
            props: {
              choice: choiceOutput(options, picked, canChoose),
              ...(filter !== undefined
                ? { filter: optionsFilterReport(props, options, picked) }
                : {}),
            },
          }),
          withKeys(
            h,
            groupKeys(config, state, model.numbered, faces, picked),
            (keys) => [
              settled
                ? SettledRow(h, {
                    open,
                    controls: options.map((option) => option.id),
                    names: options
                      .filter((option) => picked.has(option.id))
                      .map((option) => option.labelInline)
                      .filter(Boolean),
                    changes,
                    toggled: OptionsMessage.ToggledSettled(),
                  })
                : null,
              ...renderGroupChildren(
                h,
                keys,
                props.children ?? [],
                added,
                groupId,
                offered,
                faceById,
                collapsed,
                visibleKeys,
              ),
              offered
                ? h.form
                    .ref(AnotherForm)
                    .attrs(offerAttributes("form", "lf-another"))
                    .attr("part", "cell another")
                    .attr("data-lf-form", form)
                    .attr("data-lf-focus-face", "")
                    .attr("hidden", collapsed ? "" : undefined)
                    // The field's digit, ahead of its editor.
                    .children(
                      keys.badge(KeyBadge(h).key("write"), "option.write"),
                      AnotherOption(h, {
                        key: "another",
                        props: {
                          group: groupId,
                          picked: [...picked],
                          chose: model.chose,
                          added: added.map(({ id }) => id),
                          authoredIds,
                          multiple,
                          canChoose,
                          canAdd,
                        },
                      }),
                    )
                : null,
              choosable && multiple
                ? h
                    .el("lf-options-done")
                    .attrs(offerAttributes("lf-options-done", "lf-options-done"))
                    .attr("part", "cell done")
                    .attr("data-lf-form", form)
                    .attr("data-lf-joined", "")
                    .attr(
                      "data-lf-focus-face",
                      !settled && form !== "card" ? "" : undefined,
                    )
                    .attr("hidden", collapsed ? "" : undefined)
                    .children(
                      actionPress(
                        h,
                        "commit",
                        "lf-done",
                        undefined,
                        { key: "lf-done" },
                        (press) =>
                          keys
                            .control(press, "option.done")
                            .attr(
                              "data-lf-focus-face",
                              !settled && form !== "card" ? "control" : undefined,
                            )
                            .attr(
                              "aria-label",
                              answered
                                ? "Take back Done: reopen these options"
                                : "Done: these picks are complete",
                            )
                            .attr("aria-pressed", answered ? "true" : "false")
                            .attr(
                              "aria-disabled",
                              doneAvailable(state) ? undefined : "true",
                            )
                            .on("click", OptionsMessage.PressedDone())
                            .children("Done", keys.badge(KeyBadge(h), "option.done")),
                      ),
                    )
                : null,
            ],
          ),
        ),
    );
  },
});

/** What the group hears on its own `<lf-options>` that its view's handlers can't take. */
const ShowChoice = Mount.makeStream("ShowChoice", {}, (host: HTMLElement) =>
  listenEvents<OptionsMessage>((say, signal) => {
    // A click aimed at an option's body or mark picks it, where the mark is a live
    // checkbox, and is the group's: a press on an option card's marked words opens no
    // thread (annotations/composing/surface.ts). Where the group takes no pick now, the
    // click stays the page's, so those words still open theirs.
    host.addEventListener(
      "click",
      (event) => {
        const { target } = event;
        const option = target instanceof Element ? target.closest("lf-option") : null;
        if (!option || option.parentElement !== host) return;
        const mark = markOf(option);
        if (!mark || mark.ariaDisabled === "true") return;
        const aimed = aimedAt(event, option);
        if (aimed !== option && aimed !== mark) return;
        event.preventDefault();
        say(OptionsMessage.Picked({ id: option.id }));
      },
      { signal },
    );
    host.addEventListener(
      "command",
      (event) => {
        const { command, source } = event as CommandEvent;
        if (command === "--choose" && source instanceof HTMLButtonElement)
          say(
            OptionsMessage.Asked({
              value: source.value,
              words: source.textContent?.trim() ?? "",
            }),
          );
      },
      { signal },
    );
    host.addEventListener("beforematch", () => say(OptionsMessage.Revealed()), {
      capture: true,
      signal,
    });
  }),
);

const isSourceElement = (value: unknown): value is SourceElement =>
  typeof value === "object" &&
  value !== null &&
  "attrs" in value &&
  "children" in value;

export default defineWidget("lf-options", Options, {
  kept: ["settledOpen"],
  // What the obligation was answered with: the picked options' names, the group's own
  // in its order and then the user's in the order they added them.
  answerWords(value: unknown, source: unknown, state: WidgetState, get) {
    if (!isSourceElement(source)) return "";
    const picked = new Set(choiceIds(value));
    const added = additions(state);
    const authored = authoredOptionsOf(source.children).filter(
      (option) =>
        picked.has(option.attrs.id ?? "") &&
        !added.some((record) => record.id === option.attrs.id),
    );
    const words = added.filter(({ id }) => picked.has(id));
    if (authored.length + words.length < picked.size) return "";
    return (
      [
        ...authored.map(
          (option) => optionLabel(get, option) || (option.attrs.id ?? ""),
        ),
        ...words.map(({ text }) => addedWords(text)),
      ].join(", ") || "No options selected"
    );
  },
  // Whether the group's question is answered: Done pressed where the group takes several
  // options, otherwise a pick the user made.
  answered(state: WidgetState, source: unknown) {
    if (!isSourceElement(source)) return false;
    if (Object.hasOwn(source.attrs, "multiple")) return isAnswered(state);
    const choose = state.choose;
    return Boolean(
      choose && "action" in choose && choose.action && choiceIds(choose.value).length,
    );
  },
});
