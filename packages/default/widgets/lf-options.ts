/* lf-options: a question the user answers. The theme draws its options and this module
 * makes them answerable — without it the markup still reads as a decision, and nothing
 * here is load-bearing on the look (styles/options.css).
 *
 * An option's `label` is its name where Leaf calls it something, such as Questions, and
 * nothing draws it: the option shows the title its author writes in it, as a group shows
 * the heading written in it. An option without one is named by its words.
 *
 * How it is drawn (single-tree Effect UI):
 * - The group draws its own `<lf-options>`, which holds the settled row, every authored
 *   child from `props.children` directly, as the author wrote it, then what the user
 *   answered in their own words, the field they write it in, and Done. `OptionItem`
 *   (`option-face.ts`) draws each `<lf-option>` with `selected`,
 *   `hidden="until-found"`, key badge, mark (`OptionMark`), and § reference, and
 *   `OwnAnswer` draws the user's words as a picked one, and `RemovedPick` a pick whose
 *   option the author has since taken out.
 * - `choice` output is reported to `Leaf` (which `WidgetHost` publishes to `Output`),
 *   `--choose` invoker commands arrive through `Leaf`, and `settledOpen` is kept in
 *   `OptionsKept`.
 * - `ShowChoice`, the Mount on `<lf-options>`, hears there what its view's handlers
 *   can't: a click on an option's body, which `aimedAt` tells from one on something
 *   working inside it, and `beforematch` on a collapsed option. It holds nothing: a
 *   click picks where the option's mark is a live checkbox, the one the view draws
 *   while the group takes picks, and `update` decides the rest. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  aimedAt,
  comparisonChanges,
  named,
  nameOf,
  phrasing,
  readWork,
  sourceById,
  WidgetField,
  type WidgetComponent,
  Draft,
  type RenderedKeys,
  renderHost,
  renderSource,
  Focus,
  Kept,
  Leaf,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  Tell,
  UndoAction,
  widgetContract,
  type WidgetKeys,
  withKeys,
} from "/runtime/leaf.js";
import type { LfOptions } from "../registry.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { addressableWord } from "/runtime/lib/element-label.js";
import {
  inlineFromHtml,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { renderInlineMarkdown } from "/runtime/lib/markdown.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { FilterReport, FilterShare } from "./filter-share.js";
import {
  KeyBadge,
  markOf,
  markWalk,
  OptionItem,
  OwnAnswer,
  REMOVED,
  RemovedPick,
  ownAnswers,
  SECTION,
  type Face,
} from "./option-face.js";
import { SettledRow } from "./lf-options-settled.js";

// The offer, and how many of the group it takes.
const OPEN = { one: "choose one", any: "choose any" };
const SELECTED = "selected";
const KEPT = "to confirm";
const ELSE = "Something else";

/** The verb a pick records: the answer itself, or where the group takes several, a mark
 *  that waits for Done to send it. Both record `selected`, so a mark reads as a pick does
 *  and a revision sets a dropped option apart in either (`removedFrom`). */
const pickVerb = ({ multiple }: { multiple: boolean }) =>
  multiple ? "mark" : "choose";

const { props: optionsProps, RecordAction } = widgetContract<LfOptions>();
const OptionsProps = Schema.Struct(optionsProps);
type OptionsProps = typeof OptionsProps.Type;
type OptionsState = NonNullable<OptionsProps["state"]>;
type Picks = Readonly<{ value: readonly string[]; words: readonly string[] }>;
/** What stands at `verb`, or null where the user hasn't acted there. A cleared answer
 *  (`null`) picks nothing. */
function picksAt(
  state: OptionsState | undefined,
  verb: "choose" | "mark",
): Picks | null {
  const held = state?.[verb];
  if (!held?.action) return null;
  const { value, words } = held.detail;
  return { value: value ?? [], words: words ?? [] };
}
/** What the user has picked, sent or not. A group that takes one has no marks to add to
 *  its answer, though it may hold some from when it took several. */
const picksOf = ({ attrs, state }: OptionsProps): Picks | null =>
  (Object.hasOwn(attrs, "multiple") ? picksAt(state, "mark") : null) ??
  picksAt(state, "choose") ??
  picksAt(state, "mark");
const ownWords = (props: OptionsProps) => picksOf(props)?.words ?? [];
/** The options picked that the author has since taken out, by id with the name each had:
 *  those of the answer that stands, or else of the marks. */
const removedFrom = ({ attrs, state }: OptionsProps, standing: boolean) =>
  Object.entries(
    (Object.hasOwn(attrs ?? {}, "multiple") && !standing ? state?.mark : state?.choose)
      ?.detail.removed ?? {},
  );
const ownName = (words: string): Inline => inlineFromHtml(renderInlineMarkdown(words));

const available = (state: OptionsState | undefined): boolean =>
  Boolean(state?.choose?.available);

/** Whether the user has sent an answer, not taken back, to the question as it stands. */
const answeredIn = ({ state }: OptionsProps, { asking }: GroupFacts): boolean => {
  const sent = state?.choose;
  return !asking && Boolean(sent?.action && sent.detail.value);
};
/** Whether that answer says what the user's picks say. */
const doneStands = (props: OptionsProps, facts: GroupFacts): boolean => {
  const sent = picksAt(props.state, "choose");
  const now = picksOf(props);
  const same = (key: keyof Picks) =>
    JSON.stringify(sent?.[key].toSorted()) === JSON.stringify(now?.[key].toSorted());
  return answeredIn(props, facts) && same("value") && same("words");
};

const isSourceOption = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && node.tag === "lf-option";

const authoredOptionsOf = (
  children: readonly SourceNode[] | undefined,
): SourceElement[] => (children ?? []).filter(isSourceOption);

// A card's leading strong is its visible title, which can differ from its
// label. Only the first paragraph or run of prose after it travels with the
// choice. Leave side notes, drawings and later blocks on the card.
function choiceDescription(option: SourceElement | undefined): Inline {
  if (!option?.attrs.label) return "";
  let titled = false;
  const nodes: SourceNode[] = [];
  for (const node of option.children) {
    if (typeof node === "string") {
      if (!titled && node.trim()) return "";
      nodes.push(node);
    } else if (node.tag === "small") continue;
    else if (!titled) {
      if (node.tag !== "strong") return "";
      titled = true;
    } else if (
      node.tag === "p" &&
      !nodes.some((n) => typeof n !== "string" || n.trim())
    )
      return sourceInline(node);
    else if (node.ns || !phrasing(node)) break;
    else nodes.push(node);
  }
  return sourceInline(nodes);
}

const optionValue = (option: SourceElement): string =>
  option.attrs.value || option.attrs.id || "";

type GroupRef = Readonly<{ target: string; text: Inline }>;
type GroupFacts = Readonly<{
  asking: boolean;
  changes: number;
  refs: Readonly<Record<string, GroupRef>>;
  labels: Readonly<Record<string, Inline>>;
}>;

// Narrow boolean projection of whether the page currently asks this group's question, so
// answering an unrelated question stops propagating at `boolean === boolean`.
const askingAtom = Atom.family((id: string) =>
  Atom.make((get): boolean => {
    const record = readWork(get).byId.get(`widget:${id}`);
    return record !== undefined && record.state !== "ended";
  }),
);

/** What a group's page facts read: its id, whether it is `settled`, whether its
 *  question may be open (`checkAsking`), the distinct `for` targets its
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
      refs[target] = {
        target,
        text: joinInline(
          ["§ ", nameOf(get, block) || addressableWord(block) || target],
          "",
        ),
      };
    }
    const labels: Record<string, Inline> = {};
    if (key.children) {
      for (const option of authoredOptionsOf(key.children)) {
        const id = option.attrs.id ?? "";
        if (id && !option.attrs.label?.trim()) labels[id] = named(get, option);
      }
    }
    return { asking, changes, refs, labels };
  }).pipe(Atom.withEquality(Equal.equals)),
);

// A group subscribes only to the page facts its key actually reads, and structural
// equality keeps unchanged projections from re-rendering the group.
export const GroupPageFacts = UiAtom.family(pageFactsOf, { name: "Options.pageFacts" });

export const OptionsKept = Kept.atom({
  key: "settledOpen",
  schema: Schema.Boolean,
  defaultValue: () => false,
});

const OptionsModel = Schema.Struct({
  // Whether the last pick took back the answer Done sent.
  reopened: Schema.Boolean,
});

const OptionsMessage = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
  ReachedForWords: {},
  Walked: { binding: Schema.String },
  Asked: { value: Schema.String, words: Schema.String },
  ReachedField: {},
  Sent: {},
  PressedOwn: { index: Schema.Number },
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
  authored: readonly SourceElement[];
  forTargets: readonly string[];
}>;

const groupConfig = (props: OptionsProps): GroupConfig => {
  const attrs = props.attrs;
  const id = props.id ?? attrs.id ?? "";
  const authored = authoredOptionsOf(props.children);
  const choosable = !props.readonly;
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
    offered: choosable && props.surface === "page" && !Object.hasOwn(attrs, "no-other"),
    authored,
    forTargets,
  };
};

const factsKeyFor = (props: OptionsProps): FactsKey => {
  const { id, settled, choosable, authored, forTargets } = groupConfig(props);
  const hasBare = authored.some((option) => !option.attrs.label?.trim());
  return {
    id,
    settled,
    checkAsking: choosable && Boolean(id),
    targets: forTargets,
    children: hasBare ? props.children : undefined,
  };
};

type OptionEntry = Readonly<{
  id: string;
  node: SourceElement;
  label: Inline;
  name: string;
  value: string;
  recommended: boolean;
  selected: boolean;
  ref: GroupRef | null;
}>;

// Whether the option's name wears the recommendation's chip (`.lf-recommended`), which its
// mark says too.
const advised = ({ attrs, children }: SourceElement): boolean =>
  /(^|\s)lf-recommended(\s|$)/.test(attrs.class ?? "") ||
  children.some((child) => typeof child !== "string" && advised(child));

const allOptions = (
  { authored }: GroupConfig,
  facts: Pick<GroupFacts, "refs" | "labels">,
): OptionEntry[] =>
  authored.map((option) => {
    const id = option.attrs.id ?? "";
    const label: Inline = option.attrs.label?.trim() || facts.labels[id] || "";
    const target = option.attrs.for;
    return {
      id,
      node: option,
      label,
      name: inlineText(label) || id,
      value: optionValue(option),
      recommended: advised(option),
      selected: Object.hasOwn(option.attrs, "selected"),
      ref: target ? (facts.refs[target] ?? null) : null,
    };
  });

const pickedIds = (props: OptionsProps, options: readonly OptionEntry[]): string[] => [
  ...(picksOf(props)?.value ??
    options.filter((option) => option.selected).map((option) => option.id)),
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

const optionsFilterReport = (
  props: OptionsProps,
  options: readonly OptionEntry[],
  picked: ReadonlySet<string>,
): FilterReport => {
  const groupData: Record<string, string> = {};
  for (const [k, v] of Object.entries(props.attrs)) {
    if (k === "lang" || k.startsWith("data-")) groupData[k] = v;
  }
  return options.map((option) => {
    const { node } = option;
    const attrs: Record<string, string> = { ...groupData };
    for (const [k, v] of Object.entries(node.attrs)) {
      if (k === "lang" || k.startsWith("data-")) attrs[k] = v;
    }
    return {
      key: node.key,
      selected: picked.has(option.id),
      attrs,
      text: `${option.name} ${sourceText(node)}`,
    };
  });
};

const OptionsReport = Component.define({
  name: "OptionsReport",
  props: Schema.Struct({ filter: FilterReport }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    filter: {
      provider: FilterShare,
      optional: true,
      report: (_model, props) => props.filter,
    },
  },
}).logic({ init: () => null, update: {} });

export const WriteCell = Html.ref("Options.write", "div");
export const OptionsRoot = Renderer.ref<HTMLElement>("Options.root");

const reachField = () => [
  Focus.make({ ref: WriteCell, selector: "leaf-text", cause: "move" }),
  HtmlCommand.scrollIntoView(WriteCell, noop, { block: "nearest" }),
];

/** Words that answer the question leave the user on it, where the next key walks or
 *  picks, as Send leaves a thread's box for its thread (records/thread/landing.js). A
 *  question taking several stays open until Done, so its field keeps the user. */
const standOnQuestion = () => [Focus.make({ ref: OptionsRoot, cause: "return" })];

/** The draft key of a group for words of the user's own, which its picks' verb records. */
const fieldOf = (config: GroupConfig) => ({
  id: config.id,
  verb: pickVerb(config),
});
const unsentFrom = (
  kept: { readonly text: string; readonly attempt?: string | undefined } | null,
) => ({
  text: kept?.text.trim() ? kept.text : "",
  ...(kept?.attempt && { attempt: kept.attempt }),
});

// From a mark, the arrows walk the group's marks in its options' order.
// The user on the mark of an answer that a pick is about to replace goes to the pick's.
export const StandOnPick = Command.make(
  "StandOnPickedOption",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const group = Option.getOrNull(yield* refs.lookup(OptionsRoot));
      if (!group || !ownAnswers(group).some((row) => row.matches(":focus-within")))
        return;
      const option = group.querySelector(`:scope > #${CSS.escape(id)}`);
      const mark = option && markOf(option);
      if (mark) Focus.to(mark, "move");
    }),
);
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

// The group's keys: its answers, each option, the field and Done, whose digits 1–9 answer the group wherever the user is in it
// (`/runtime/leaf.js`, `withKeys`, `answer`). Each mark and digit stands in its option's
// own view, and the field, Done and their digits in the group's.
const groupKeys = (
  config: GroupConfig,
  props: OptionsProps,
  drawnOptions: readonly DrawnOption[],
): RenderedKeys<OptionsMessage> => {
  const { offered, multiple, choosable } = config;
  const choosing = available(props.state);
  if (!choosable) return { title: SECTION, rows: [] };
  return {
    title: SECTION,
    rows: [
      ...drawnOptions.map(({ option, filteredOut }) => ({
        id: `option.choose-${option.id}`,
        answer: true,
        title: option.label || option.id,
        description: choiceDescription(option.node),
        when: choosing && !filteredOut,
        message: OptionsMessage.Picked({ id: option.id }),
      })),
      ...(offered
        ? [
            {
              id: "option.write",
              answer: true,
              title: ELSE,
              description: joinInline(ownWords(props).map(ownName), ", "),
              when: choosing,
              message: OptionsMessage.ReachedField(),
            },
          ]
        : []),
      ...(multiple
        ? [
            {
              id: "option.done",
              answer: true,
              title: "Done",
              when: available(props.state),
              message: OptionsMessage.PressedDone(),
            },
          ]
        : []),
    ],
  };
};

const record = (
  verb: "choose" | "mark",
  { value, words }: Picks,
  summary: string,
  attempt?: string,
) =>
  RecordAction.make({
    verb,
    detail: words.length ? { value, words } : { value },
    summary,
    ...(attempt && { attempt }),
  });

const clearAnswer = (summary: string) =>
  RecordAction.make({ verb: "choose", detail: { value: null }, summary });

/** The picks as an answer reads: the options' names in the group's order, then the user's
 *  own words. */
const namesOf = (options: readonly OptionEntry[], { value, words }: Picks) =>
  [
    ...options.filter(({ id }) => value.includes(id)).map(({ name }) => name),
    ...words.map((text) => inlineText(ownName(text))),
  ].join(", ") || "No options selected";

/** Records a pick: `says` names the change where it marks one of several, and an answer
 *  says itself. A mark that changes picks Done has sent takes the answer back first, so
 *  the question is open until Done sends the new picks, at each undo too. A single choice
 *  left with nothing clears the answer. */
const pick = (
  props: OptionsProps,
  facts: GroupFacts,
  options: readonly OptionEntry[],
  picks: Picks,
  says: string,
  attempt?: string,
) => {
  if (groupConfig(props).multiple)
    return [
      ...(answeredIn(props, facts) ? takeBack(props, facts, options) : []),
      record("mark", picks, says, attempt),
    ];
  return [
    picks.value.length || picks.words.length
      ? record("choose", picks, namesOf(options, picks), attempt)
      : clearAnswer(says),
  ];
};
/** Takes the group's answer back, and leaves its marks. Words the user answered in while the
 *  question took one answer are in no mark yet, so they are marked first, or they would go
 *  back to the field. */
const takeBack = (
  props: OptionsProps,
  facts: GroupFacts,
  options: readonly OptionEntry[],
) => {
  const picks = pickedWith(props, facts);
  const unmarked = picks.words.length > 0 && !picksAt(props.state, "mark");
  return [
    ...(unmarked ? [record("mark", picks, namesOf(options, picks))] : []),
    clearAnswer("Took back the answer"),
  ];
};

/** What the user has picked, with `text` joining it as an answer in their own words. */
const pickedWith = (props: OptionsProps, facts: GroupFacts, text?: string): Picks => {
  const config = groupConfig(props);
  if (text !== undefined && !config.multiple) return { value: [], words: [text] };
  const own = ownWords(props);
  return {
    value: pickedIds(props, allOptions(config, facts)),
    words: text === undefined ? own : [...own.filter((words) => words !== text), text],
  };
};

const pickInWords = (
  props: OptionsProps,
  facts: GroupFacts,
  { text, attempt }: { text: string; attempt?: string | undefined },
) => {
  const config = groupConfig(props);
  const picks = pickedWith(props, facts, text);
  return pick(
    props,
    facts,
    allOptions(config, facts),
    picks,
    `Added “${text}”`,
    attempt,
  );
};

interface DrawnOption {
  readonly option: OptionEntry;
  readonly filteredOut: boolean;
  readonly face: Face;
}

const renderGroupChildren = (
  h: Html.H<OptionsMessage>,
  keys: WidgetKeys,
  children: readonly SourceNode[],
  groupId: string,
  offered: boolean,
  drawnOptions: readonly DrawnOption[],
  collapsed: boolean,
) => {
  const byKey = new Map(drawnOptions.map((row) => [row.option.node.key, row]));
  return children.map((child) => {
    const row = isSourceOption(child) && byKey.get(child.key);
    return row
      ? OptionItem(h, {
          ...row,
          keys,
          pick: (id) => OptionsMessage.Picked({ id }),
          walk: (binding) => OptionsMessage.Walked({ binding }),
          groupId,
          offered,
          collapsed,
        })
      : renderSource(h, child);
  });
};

export const Options = Html.component({
  name: "Options",
  props: OptionsProps,
  model: OptionsModel,
  message: OptionsMessage,
  reads: {
    settledOpen: {
      provider: OptionsKept,
      select: (_model, props) => props,
    },
    facts: {
      provider: GroupPageFacts,
      select: (_model, props) => factsKeyFor(props),
    },
    unsent: {
      provider: Draft,
      select: (_model, props) => fieldOf(groupConfig(props)),
      onChange: (kept) => (kept?.text.trim() ? OptionsMessage.Revealed() : undefined),
    },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--choose"
          ? OptionsMessage.Asked({ value: ask.value, words: ask.label })
          : undefined,
    },
    filter: {
      provider: FilterShare,
      optional: true,
    },
  },
}).make({
  init: () => ({ reopened: false }),
  update: {
    ReachedField: ($) => (available($.props.state) ? $.run(...reachField()) : $.model),
    Sent: ($) => {
      if (!available($.props.state)) return $.model;
      const sent = unsentFrom($.reads.unsent);
      const answers = sent.text !== "";
      const land =
        answers && !groupConfig($.props).multiple ? standOnQuestion : reachField;
      return (answers ? $.run(...pickInWords($.props, $.reads.facts, sent)) : $).run(
        ...land(),
      );
    },
    PressedOwn: ($, { index }) => {
      const { props } = $;
      const config = groupConfig(props);
      const own = ownWords(props);
      const text = own[index];
      if (!available(props.state)) return $.model;
      const options = allOptions(config, $.reads.facts);
      const value = pickedIds(props, options);
      // After the user's words come the picks no longer offered. An act names only what
      // the page offers, so the same picks again take those back.
      if (text === undefined)
        return $.run(
          ...pick(
            props,
            $.reads.facts,
            options,
            { value, words: own },
            `Took back what is ${REMOVED}`,
          ),
        ).run(...standOnQuestion());
      if (!config.multiple && $.reads.facts.asking)
        return $.run(
          ...pick(props, $.reads.facts, options, { value, words: own }, text),
        );
      const words = own.filter((each) => each !== text);
      return $.run(
        ...pick(props, $.reads.facts, options, { value, words }, `Took back “${text}”`),
      ).run(...reachField());
    },
    Picked: ($, { id }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state)) return $.model;
      const options = allOptions(config, $.reads.facts);
      const option = options.find((o) => o.id === id);
      if (!option) return $.model;
      const was = pickedIds($.props, options);
      const next = config.multiple ? was.filter((picked) => picked !== id) : [];
      // While a single choice's question is asked, a press on the pick it keeps answers
      // with that pick rather than taking it back: the user's own, where a revision asks
      // again, or one the author marked. The view draws it as not yet the answer (`kept`).
      const dropped = was.includes(id) && (config.multiple || !$.reads.facts.asking);
      if (!dropped) next.push(id);
      const says = !next.length
        ? "Cleared selection"
        : dropped
          ? `Dropped “${option.name}”`
          : `Chose “${option.name}”`;
      const own = ownWords($.props);
      const gone = removedFrom($.props, answeredIn($.props, $.reads.facts));
      if (config.multiple || !(own.length || gone.length))
        return $.evolve({ reopened: answeredIn($.props, $.reads.facts) }).run(
          ...pick($.props, $.reads.facts, options, { value: next, words: own }, says),
        );
      return $.run(StandOnPick.make({ id }).pipe(Command.asNoop)).run(
        ...pick($.props, $.reads.facts, options, { value: next, words: [] }, says),
      );
    },
    // The second click of a double-click selected a word, so the first was on its way to
    // the word too, and the pick it made goes back, with the answer it took back.
    ReachedForWords: ($) => {
      const { multiple } = groupConfig($.props);
      const verbs = multiple
        ? ["mark", ...($.model.reopened ? ["choose"] : [])]
        : ["choose"];
      return $.run(...verbs.map((verb) => UndoAction.make({ verb })));
    },
    Walked: ($, { binding }) => $.run(WalkMarks.make({ binding }).pipe(Command.asNoop)),
    // `--choose`: the pick of the one option carrying `value`, or the empty pick. A
    // value two options carry doesn't say which the user picks, so it picks nothing.
    Asked: ($, { value, words }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state)) return $.model;
      const options = allOptions(config, $.reads.facts);
      const ids = options
        .filter((option) => option.value === value)
        .map((option) => option.id);
      if (ids.length !== (value ? 1 : 0)) return $.model;
      return $.run(
        ...pick($.props, $.reads.facts, options, { value: ids, words: [] }, words),
      );
    },
    PressedDone: ($) => {
      const { props } = $;
      const { facts } = $.reads;
      const config = groupConfig(props);
      if (!available(props.state)) return $.model;
      const left = unsentFrom($.reads.unsent);
      const adds = left.text !== "" && config.offered;
      if (!adds && doneStands(props, facts)) return $.model;
      const options = allOptions(config, facts);
      const picks = pickedWith(props, facts, adds ? left.text : undefined);
      return $.run(
        ...(adds
          ? pick(props, facts, options, picks, `Added “${left.text}”`, left.attempt)
          : []),
        record("choose", picks, namesOf(options, picks)),
      );
    },
    ToggledSettled: ($) => $.run(OptionsKept.set($.props, !$.reads.settledOpen)),
    // Find in page or Resume writing reaching what a settled group folds opens it, and so
    // do words the user has yet to send.
    Revealed: ($) =>
      $.reads.settledOpen || !groupConfig($.props).settled
        ? $.model
        : $.run(OptionsKept.set($.props, true)),
  },
  view: (h) => {
    const props = h.props;
    const config = groupConfig(props);
    const { state } = props;
    const { id: groupId, multiple, settled, choosable, offered } = config;
    const { asking, changes } = h.reads.facts;
    const taken = state?.choose?.delivered ? picksAt(state, "choose") : null;
    const filter = h.reads.filter;
    const visibleKeys =
      filter !== null && filter !== undefined ? new Set(filter) : null;
    const options = allOptions(config, h.reads.facts);
    const optionIds = options.map((option) => option.id);
    const picked = new Set(pickedIds(props, options));
    const own = ownWords(props).map((words) => ({ words, name: ownName(words) }));
    const standing = answeredIn(props, h.reads.facts);
    const removed = removedFrom(props, standing);
    const open = h.reads.settledOpen;
    const collapsed = settled && !open;
    const done = doneStands(props, h.reads.facts);
    const canChoose = available(state);
    // The one answer a question keeps as it is asked again waits to be confirmed.
    const confirms = asking && !multiple;
    const drawnOptions: DrawnOption[] = options.map((option, index) => {
      const kept = confirms && picked.has(option.id);
      const checked = picked.has(option.id) && !kept;
      const word = kept ? KEPT : OPEN[multiple ? "any" : "one"];
      return {
        option,
        filteredOut: visibleKeys !== null && !visibleKeys.has(option.node.key),
        face: {
          mark: choosable ? "press" : checked ? "image" : "none",
          checked,
          kept,
          delivered: checked && Boolean(taken?.value.includes(option.id)),
          name: choosable
            ? `${word}: ${option.name}${option.recommended ? ", recommended" : ""}, ${index + 1} of ${options.length}`
            : `${SELECTED}: ${option.name}`,
          available: canChoose,
          ref: option.ref,
        },
      };
    });

    return renderHost(h, (root) =>
      root
        .ref(OptionsRoot)
        .onMount(
          ShowChoice({
            onPage: props.surface === "page",
            hasUnsent: Boolean(settled && offered && h.reads.unsent?.text.trim()),
          }),
        )
        .children(
          Tell(h, {
            key: "choice",
            props: { outputs: { choice: choiceOutput(options, picked, canChoose) } },
          }),
          filter !== undefined
            ? OptionsReport(h, {
                key: "report",
                props: { filter: optionsFilterReport(props, options, picked) },
              })
            : null,
          withKeys(h, groupKeys(config, props, drawnOptions), (keys) => [
            settled
              ? SettledRow(h, {
                  open,
                  controls: optionIds,
                  names: [
                    ...options
                      .filter((option) => picked.has(option.id))
                      .map((option) => option.label),
                    ...own.map(({ name }) => name),
                    ...removed.map(([, name]) => name),
                  ].filter(Boolean),
                  changes,
                  toggled: OptionsMessage.ToggledSettled(),
                })
              : null,
            ...renderGroupChildren(
              h,
              keys,
              props.children ?? [],
              groupId,
              offered,
              drawnOptions,
              collapsed,
            ),
            ...own.map(({ words, name }, index) =>
              OwnAnswer(h, {
                groupId,
                words,
                face: {
                  mark: offered ? "press" : "image",
                  checked: !confirms,
                  kept: confirms,
                  delivered: !confirms && Boolean(taken?.words.includes(words)),
                  name: confirms
                    ? `${KEPT}: ${inlineText(name)}`
                    : offered
                      ? inlineText(name)
                      : `${SELECTED}: ${inlineText(name)}`,
                  available: canChoose,
                  ref: null,
                },
                press: OptionsMessage.PressedOwn({ index }),
                walk: (binding) => OptionsMessage.Walked({ binding }),
                collapsed,
              }),
            ),
            ...removed.map(([id, name], index) =>
              RemovedPick(h, {
                id,
                name,
                face: {
                  mark: choosable ? "press" : "image",
                  // Done sends only what is offered, so one not yet sent isn't picked.
                  checked: standing,
                  kept: !standing,
                  gone: true,
                  delivered: standing && taken !== null,
                  name: `${REMOVED}: ${name}`,
                  available: canChoose,
                  ref: null,
                },
                press: OptionsMessage.PressedOwn({ index: own.length + index }),
                walk: (binding) => OptionsMessage.Walked({ binding }),
                collapsed,
              }),
            ),
            offered
              ? h.div
                  .key("write")
                  .ref(WriteCell)
                  .attrs(offerAttributes("div", "lf-options-write"))
                  .attr("part", "cell write")
                  .attr("data-lf-focus-face", "")
                  .attr("hidden", collapsed ? "until-found" : undefined)
                  // The field's digit, ahead of its editor.
                  .children(
                    keys.badge(KeyBadge(h).key("write"), "option.write"),
                    WidgetField(h, {
                      key: "field",
                      props: {
                        widget: groupId,
                        verb: pickVerb(config),
                        name: "answer",
                        label: ELSE,
                        hint: `${ELSE}…`,
                        sends: multiple ? "add" : "answer",
                        refusesMedia: "Images can’t go in an answer",
                        cornerAtRest: false,
                        framed: false,
                        busy: !canChoose,
                      },
                      onEmit: {
                        RequestedSend: () => OptionsMessage.Sent(),
                      },
                    }),
                    h.span
                      .key("circle")
                      .attr("part", "circle")
                      .attr("aria-hidden", "true")
                      .on("click", OptionsMessage.Sent()),
                  )
              : null,
            choosable && multiple
              ? h
                  .el("lf-options-done")
                  .attrs(offerAttributes("lf-options-done", "lf-options-done"))
                  .attr("part", "cell done")
                  .attr("hidden", collapsed ? "" : undefined)
                  .children(
                    actionPress(
                      h,
                      "commit",
                      "lf-done",
                      undefined,
                      { key: "lf-done" },
                      (press) => {
                        const emptyDone = done && picked.size === 0 && own.length === 0;
                        const delivered = emptyDone && taken !== null;
                        return keys
                          .control(press, "option.done")
                          .attr("aria-pressed", done ? "true" : "false")
                          .attr("aria-disabled", canChoose ? undefined : "true")
                          .attr("title", delivered ? "Delivered" : undefined)
                          .on("click", OptionsMessage.PressedDone())
                          .children(
                            !delivered
                              ? keys.badge(KeyBadge(h).key("key"), "option.done")
                              : null,
                            emptyDone
                              ? symbolSvg(
                                  h,
                                  delivered ? "delivered" : "check",
                                  "lf-picked",
                                )
                              : null,
                            "Done",
                          );
                      },
                    ),
                  )
              : null,
          ]),
        ),
    );
  },
});

// A phone stops counting taps as a double one before a slow double tap ends, so a
// finger's is timed here. It is long because an answer cleared by mistake goes unseen,
// while one that didn't clear is only pressed again.
const DOUBLE_TAP_MS = 1000;

/** What the group hears on its own `<lf-options>` that its view's handlers can't take. */
const ShowChoice = Mount.makeStream(
  "ShowChoice",
  { args: { onPage: Schema.Boolean, hasUnsent: Schema.Boolean } },
  (host: HTMLElement, { onPage, hasUnsent }, changes) =>
    listenEvents<OptionsMessage>((say, signal) => {
      // A click aimed at an option's body or mark picks it, where the mark is a live
      // checkbox, and is the group's: a press on an option card's marked words opens no
      // thread (annotations/composing/box.ts). Where the group takes no pick now, the
      // click stays the page's, so those words still open theirs.
      let picked: Element | null = null;
      let pickedAt = 0;
      let words = false;
      // Safari says a finger's click is a mouse's, so its press says what pressed.
      let finger = false;
      host.addEventListener(
        "pointerdown",
        (event) => {
          finger = event.pointerType === "touch";
        },
        { signal },
      );
      host.addEventListener(
        "click",
        (event) => {
          const { target } = event;
          const option = target instanceof Element ? target.closest("lf-option") : null;
          const first = picked;
          picked = null;
          if (!option || option.parentElement !== host) return;
          const mark = markOf(option);
          if (!mark || mark.ariaDisabled === "true") return;
          const aimed = aimedAt(event, option);
          const own = ownAnswers(host).indexOf(option);
          if (own >= 0) {
            if (aimed !== mark) return;
            event.preventDefault();
            say(OptionsMessage.PressedOwn({ index: own }));
            return;
          }
          // A double-click's second click is for the word it selects, and so are the
          // clicks that follow it at once, as a triple-click's third.
          words = event.detail > 1 && (words || !aimed);
          if (words && first === option) say(OptionsMessage.ReachedForWords());
          if (words || (aimed !== option && aimed !== mark)) return;
          if (event.detail && aimed === option && mark.matches(":focus")) return;
          event.preventDefault();
          if (aimed === option && onPage && !option.matches(":focus-within"))
            Focus.to(option, "press");
          picked = option;
          const doubled = finger
            ? event.timeStamp - pickedAt < DOUBLE_TAP_MS
            : event.detail > 1;
          pickedAt = event.timeStamp;
          // A double press on one option is one press; a later one can take the pick back.
          if (doubled && first === option) return;
          say(OptionsMessage.Picked({ id: option.id }));
        },
        { signal },
      );
      host.addEventListener("beforematch", () => say(OptionsMessage.Revealed()), {
        capture: true,
        signal,
      });
    }).pipe(
      // Words the user has yet to send open a settled group, whether they were there
      // when it mounted or the group settled over them in a revision.
      Stream.merge(
        Stream.concat(
          Stream.succeed(hasUnsent),
          Stream.map(changes, (next) => next.hasUnsent),
        ).pipe(
          Stream.changes,
          Stream.filter((unsent) => unsent),
          Stream.map(() => OptionsMessage.Revealed()),
        ),
      ),
    ),
);

export default Options satisfies WidgetComponent;
