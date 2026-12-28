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
 *   `OwnAnswer` draws the user's words as a picked one.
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
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  aimedAt,
  comparisonChanges,
  draft,
  focusDestination,
  named,
  nameOf,
  pageLinks,
  phrasing,
  readWork,
  scrollIntoView,
  sourceById,
  WidgetField,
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
  sourceInline,
  sourceText,
  TakeBack,
  type WidgetKeys,
  WidgetOutput,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { readThreads } from "/runtime/threads.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import {
  inlineFromHtml,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { renderInlineMarkdown } from "/runtime/lib/markdown.js";
import { Choice } from "./choice-schema.js";
import { FilterReport, FilterShare } from "./filter-share.js";
import {
  KeyBadge,
  markOf,
  markWalk,
  OptionItem,
  OwnAnswer,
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

function choiceIds(value: unknown): readonly string[] {
  if (!Array.isArray(value))
    throw new Error("An option choice must contain option ids");
  const ids: unknown[] = value;
  if (!ids.every((id): id is string => typeof id === "string"))
    throw new Error("An option choice must contain string ids");
  return ids;
}

const ownWords = (state: WidgetState | undefined): readonly string[] =>
  (state?.choose?.detail?.words as readonly string[] | undefined) ?? [];
const ownName = (words: string): Inline =>
  inlineFromHtml(renderInlineMarkdown(words, pageLinks));

/** Whether an act of the user's stands at `verb`. */
function acted(state: WidgetState | undefined, verb: "choose" | "answer"): boolean {
  const held = state?.[verb];
  return Boolean(held && "action" in held && held.action);
}

const available = (
  state: WidgetState | undefined,
  verb: "choose" | "answer",
): boolean => Boolean(state?.[verb]?.available);

/** Whether Done sent what the user's picks still say. Once they change one, the question
 * is open again until Done sends the new picks, as in `lf-table`. Neither a refused pick
 * nor a version that removes a picked option changes what they sent, so with no pick
 * standing Done stands, and an option no longer offered counts for nothing. */
const doneStands = (
  state: WidgetState | undefined,
  authored: readonly SourceElement[],
): boolean => {
  if (!acted(state, "answer")) return false;
  const sent = state?.answer?.detail;
  const now = acted(state, "choose") && state?.choose?.detail;
  if (!sent?.value || !now) return true;
  const picks = (detail: Readonly<Record<string, unknown>>) =>
    JSON.stringify([
      choiceIds(detail.value)
        .filter((id) => authored.some((option) => option.attrs.id === id))
        .sort(),
      (detail.words as readonly string[] | undefined) ?? [],
    ]);
  return picks(sent) === picks(now);
};

const doneAvailable = (
  state: WidgetState | undefined,
  authored: readonly SourceElement[],
): boolean => {
  const answer = state?.answer;
  return doneStands(state, authored)
    ? Boolean(answer && "undoable" in answer && answer.undoable)
    : Boolean(answer?.available);
};

const isSourceOption = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && node.tag === "lf-option";

const authoredOptionsOf = (
  children: readonly SourceNode[] | undefined,
): SourceElement[] => (children ?? []).filter(isSourceOption);

const optionLabel = (get: Parameters<typeof named>[0], option: SourceElement): Inline =>
  option.attrs.label?.trim() || named(get, option);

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
  delivered: boolean;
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

// Whether a turn of the agent's took in the answer that stands and didn't give it back.
// A page task can still speak for an older update (`workflow`), and a thread's task for
// messages too, so a pick in a thread is read from its own workflow.
const deliveredAtom = Atom.family((id: string) =>
  Atom.make((get): boolean => {
    const { byId } = readWork(get);
    const { answered, answer, thread } = byId.get(`widget:${id}`) ?? {};
    const event = answered && answer?.event;
    if (!event) return false;
    const sent = thread
      ? readThreads(get)
          .threads.find((each) => each.id === thread)
          ?.workflows.find(({ input }) => input === event.id)
      : byId.get(event.id);
    if (!sent) return true; // The agent is done with it, so Leaf keeps no work for it.
    if ("workflow" in sent && sent.workflow !== sent.id) return false;
    return "taken_in" in sent && !!sent.taken_in && sent.reason !== "handed_back";
  }),
);

/** What a group's page facts read: its id, whether it is `settled`, whether its
 *  single-choice question may be open (`checkAsking`), the distinct `for` targets its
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
    const delivered = key.id ? get(deliveredAtom(key.id)) : false;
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
    return { asking, delivered, changes, refs, labels };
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
  numbered: Schema.Array(Schema.String),
});

const UnsentWords = { text: Schema.String, attempt: Schema.optional(Schema.String) };
const OptionsMessage = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
  ReachedForWords: {},
  Walked: { binding: Schema.String },
  Asked: { value: Schema.String, words: Schema.String },
  ReachedField: {},
  Wrote: { text: Schema.String },
  Sent: UnsentWords,
  PressedOwn: { index: Schema.Number },
  Numbered: { ids: Schema.Array(Schema.String) },
  PressedDone: {},
  Finished: UnsentWords,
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
  node: SourceElement;
  label: Inline;
  name: string;
  value: string;
  recommended: boolean;
  selected: boolean;
  ref: GroupRef | null;
}>;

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
      recommended: Object.hasOwn(option.attrs, "recommended"),
      selected: Object.hasOwn(option.attrs, "selected"),
      ref: target ? (facts.refs[target] ?? null) : null,
    };
  });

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
  const groupData: Record<string, string> = {};
  for (const [k, v] of Object.entries(props.attrs ?? {})) {
    if (k.startsWith("data-")) groupData[k] = v;
  }
  return options.map((option) => {
    const { node } = option;
    const attrs: Record<string, string> = { ...groupData };
    for (const [k, v] of Object.entries(node.attrs)) {
      if (k.startsWith("data-")) attrs[k] = v;
    }
    return {
      key: node.key,
      selected: picked.has(option.id),
      attrs,
      text: `${option.name} ${sourceText(node)}`,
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

// The identities a group numbers, in its options' order, read from ids alone.
const identitiesFor = (props: OptionsProps) => {
  const config = groupConfig(props);
  return config.choosable
    ? [
        ...config.authored.map((option) => `choose:${option.attrs.id ?? ""}`),
        ...(config.offered ? ["write"] : []),
        ...(config.multiple ? ["done"] : []),
      ]
    : [];
};

const WriteCell = Html.ref("Options.write", "div");
const OptionsRoot = Renderer.ref<HTMLElement>("Options.root");

export const ReachField = Command.make("ReachOptionsField", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const cell = Option.getOrNull(yield* refs.lookup(WriteCell));
    const field = cell?.querySelector<HTMLElement>("leaf-text");
    if (!field) return;
    focusDestination(field, "move");
    scrollIntoView(field, { block: "nearest" });
  }),
);

/** Words that answer the question leave the user on it, where the next key walks or
 *  picks, as Send leaves a thread's box for its thread (records/thread/landing.js). A
 *  question taking several stays open until Done, so its field keeps the user. */
export const StandOnQuestion = Command.make("StandOnQuestion", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const group = Option.getOrNull(yield* refs.lookup(OptionsRoot));
    if (group) focusDestination(group, "return");
  }),
);

const WordsArgs = { group: Schema.String, text: Schema.String };
const KeepWords = Command.make("KeepOwnWords", { args: WordsArgs }, ({ group, text }) =>
  Effect.sync(() => {
    draft(group, "choose").save(text);
    return Component.noop;
  }),
);
const unsent = (group: string) => {
  const kept = draft(group, "choose").read();
  return {
    text: kept?.text.trim() ?? "",
    ...(kept?.attempt && { attempt: kept.attempt }),
  };
};
export const ReadUnsent = Command.make(
  "ReadUnsentWords",
  { args: { group: Schema.String } },
  ({ group }) => Effect.sync(() => OptionsMessage.Finished(unsent(group))),
);

const hearUnsent = (group: string) =>
  Subscription.make("unsent-words", group, () =>
    listenEvents<OptionsMessage>((say) => {
      const hear = () => {
        if (unsent(group).text) say(OptionsMessage.Revealed());
      };
      hear();
      return draft(group, "choose").watch(hear);
    }),
  );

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
      if (mark) focusDestination(mark, "move");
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

// The group's keys: its answers, each option, the field and Done, which Questions draws as
// answer buttons and whose digits 1–9 answer the group wherever the user is in it
// (effect-widget.js, `withKeys`, `decision`). Each mark and digit stands in its option's
// own view, and the field, Done and their digits in the group's.
const groupKeys = (
  config: GroupConfig,
  state: WidgetState | undefined,
  identities: readonly string[],
  drawnOptions: readonly DrawnOption[],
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
      ...drawnOptions.map(({ option, face, filteredOut }) => ({
        id: `option.choose-${option.id}`,
        contextKeys: digit(`choose:${option.id}`),
        decision: true,
        title: option.label || option.id,
        description: choiceDescription(option.node),
        recommended: option.recommended,
        chosen: face.checked,
        when: choosing && !filteredOut,
        message: OptionsMessage.Picked({ id: option.id }),
      })),
      ...(offered
        ? [
            {
              id: "option.write",
              contextKeys: digit("write"),
              decision: true,
              title: ELSE,
              description: joinInline(ownWords(state).map(ownName), ", "),
              chosen: ownWords(state).length > 0,
              when: choosing,
              message: OptionsMessage.ReachedField(),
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
              chosen: doneStands(state, config.authored),
              title: "Done",
              when: doneAvailable(state, config.authored),
              message: OptionsMessage.PressedDone(),
            },
          ]
        : []),
    ],
  };
};

const choose = (
  value: readonly string[],
  words: readonly string[],
  says: string,
  attempt?: string,
) =>
  RecordAction.make({
    verb: "choose",
    detail: words.length ? { value, words } : { value },
    says,
    ...(attempt && { attempt }),
  }).pipe(Command.asNoop);

/** What the user has picked, with `text` joining it as an answer in their own words. */
const pickedWith = (props: OptionsProps, facts: GroupFacts, text?: string) => {
  const config = groupConfig(props);
  if (text !== undefined && !config.multiple) return { value: [], words: [text] };
  const own = ownWords(props.state);
  return {
    value: pickedIds(props, allOptions(config, facts)),
    words: text === undefined ? own : [...own.filter((words) => words !== text), text],
  };
};

const answerInWords = (
  props: OptionsProps,
  facts: GroupFacts,
  { text, attempt }: { text: string; attempt?: string | undefined },
) => {
  const { value, words } = pickedWith(props, facts, text);
  return choose(value, words, `Answered “${text}”`, attempt);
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
      : drawSource(h, child);
  });
};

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
    numbered: identitiesFor($.props),
  }),
  // Each option keeps the number it was first drawn with, so one a revision brings takes
  // the next number rather than another's. Once none of the options stands, the numbers
  // start again.
  onPropsChange: (props) => OptionsMessage.Numbered({ ids: identitiesFor(props) }),
  update: {
    ReachedField: ($) =>
      available($.props.state, "choose")
        ? $.run(ReachField.make().pipe(Command.asNoop))
        : $.model,
    Wrote: ($, { text }) =>
      $.run(KeepWords.make({ group: groupConfig($.props).id, text })),
    Sent: ($, sent) => {
      if (!available($.props.state, "choose")) return $.model;
      const answers = sent.text !== "";
      const land =
        answers && !groupConfig($.props).multiple ? StandOnQuestion : ReachField;
      return (answers ? $.run(answerInWords($.props, $.reads.facts, sent)) : $).run(
        land.make().pipe(Command.asNoop),
      );
    },
    PressedOwn: ($, { index }) => {
      const { props } = $;
      const config = groupConfig(props);
      const own = ownWords(props.state);
      const text = own[index];
      if (text === undefined || !available(props.state, "choose")) return $.model;
      const picked = pickedIds(props, allOptions(config, $.reads.facts));
      if (!config.multiple && $.reads.facts.asking)
        return $.run(choose(picked, own, `Answered “${text}”`));
      return $.run(
        choose(
          picked,
          own.filter((words) => words !== text),
          `Took back “${text}”`,
        ),
      ).run(ReachField.make().pipe(Command.asNoop));
    },
    Numbered: ($, { ids }) => {
      const { numbered } = $.model;
      const stands = ids.some(
        (id) => id.startsWith("choose:") && numbered.includes(id),
      );
      return $.evolve({ numbered: stands ? [...new Set([...numbered, ...ids])] : ids });
    },
    Picked: ($, { id }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state, "choose")) return $.model;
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
      const own = ownWords($.props.state);
      if (config.multiple || !own.length) return $.run(choose(next, own, says));
      return $.run(StandOnPick.make({ id }).pipe(Command.asNoop)).run(
        choose(next, [], says),
      );
    },
    // The second click of a double-click selected a word, so the first was on its way to
    // the word too, and the pick it made goes back.
    ReachedForWords: ($) =>
      $.run(TakeBack.make({ verb: "choose" }).pipe(Command.asNoop)),
    Walked: ($, { binding }) => $.run(WalkMarks.make({ binding }).pipe(Command.asNoop)),
    // `--choose`: the pick of the one option carrying `value`, or the empty pick. A
    // value two options carry doesn't say which the user picks, so it picks nothing.
    Asked: ($, { value, words }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state, "choose")) return $.model;
      const ids = allOptions(config, $.reads.facts)
        .filter((option) => option.value === value)
        .map((option) => option.id);
      if (ids.length !== (value ? 1 : 0)) return $.model;
      return $.run(choose(ids, [], words));
    },
    PressedDone: ($) => {
      const state = $.props.state;
      const { id, authored } = groupConfig($.props);
      if (!doneAvailable(state, authored)) return $.model;
      return doneStands(state, authored)
        ? $.run(TakeBack.make({ verb: "answer" }).pipe(Command.asNoop))
        : $.run(ReadUnsent.make({ group: id }));
    },
    Finished: ($, left) => {
      const { props } = $;
      const sends =
        left.text !== "" &&
        groupConfig(props).offered &&
        available(props.state, "choose");
      return (sends ? $.run(answerInWords(props, $.reads.facts, left)) : $).run(
        RecordAction.make({
          verb: "answer",
          detail: pickedWith(props, $.reads.facts, sends ? left.text : undefined),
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
    // Find in page or Resume writing reaching what a settled group folds opens it, and so
    // do words the user has yet to send.
    Revealed: ($) => {
      if ($.model.open || !groupConfig($.props).settled) return $.model;
      const id = groupConfig($.props).id;
      return $.evolve({ open: true }).run(
        Kept.set({ id, name: "settledOpen", scope: $.props.scope }, true),
      );
    },
  },
  subscriptions: ({ props }) => {
    const { id, settled, offered } = groupConfig(props);
    return settled && offered ? [hearUnsent(id)] : [];
  },
  view: (h, model) => {
    const props = h.props;
    const config = groupConfig(props);
    const { state } = props;
    const { id: groupId, multiple, settled, choosable, offered } = config;
    const { asking, changes, delivered } = h.reads.facts;
    const filter = h.reads.filter;
    const visibleKeys =
      filter !== null && filter !== undefined ? new Set(filter) : null;
    const options = allOptions(config, h.reads.facts);
    const optionIds = options.map((option) => option.id);
    const picked = new Set(pickedIds(props, options));
    const own = ownWords(state).map((words) => ({ words, name: ownName(words) }));
    const { open } = model;
    const collapsed = settled && !open;
    const done = doneStands(state, config.authored);
    const canChoose = available(state, "choose");
    const drawnOptions: DrawnOption[] = options.map((option, index) => {
      const kept = asking && picked.has(option.id);
      const checked = picked.has(option.id) && !kept;
      const word = kept ? KEPT : OPEN[multiple ? "any" : "one"];
      return {
        option,
        filteredOut: visibleKeys !== null && !visibleKeys.has(option.node.key),
        face: {
          mark: choosable ? "press" : checked ? "image" : "none",
          checked,
          kept,
          delivered: checked && delivered,
          name: choosable
            ? `${word}: ${option.name}${option.recommended ? ", recommended" : ""}, ${index + 1} of ${options.length}`
            : `${SELECTED}: ${option.name}`,
          available: canChoose,
          ref: option.ref,
        },
      };
    });

    return drawRoot(h, (root) =>
      root
        .ref(OptionsRoot)
        .onMount(ShowChoice({ onPage: props.surface === "page" }))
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
            groupKeys(config, state, model.numbered, drawnOptions),
            (keys) => [
              settled
                ? SettledRow(h, {
                    open,
                    controls: optionIds,
                    names: [
                      ...options
                        .filter((option) => picked.has(option.id))
                        .map((option) => option.label),
                      ...own.map(({ name }) => name),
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
                  words,
                  face: {
                    mark: offered ? "press" : "image",
                    checked: !asking,
                    kept: asking,
                    delivered: delivered && !asking,
                    name: asking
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
                          verb: "choose",
                          name: "answer",
                          label: ELSE,
                          hint: `${ELSE}…`,
                          sends: multiple ? "add" : "answer",
                          refusesMedia: "Images can’t go in an answer",
                          cornerAtRest: false,
                          busy: !canChoose,
                        },
                        onEmit: {
                          Edited: ({ value }) => OptionsMessage.Wrote({ text: value }),
                          RequestedSend: () => OptionsMessage.Sent(unsent(groupId)),
                        },
                      }),
                      h.span
                        .key("circle")
                        .attr("part", "circle")
                        .attr("aria-hidden", "true")
                        .on("click", () => OptionsMessage.Sent(unsent(groupId))),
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
                        (press) =>
                          keys
                            .control(press, "option.done")
                            .attr("aria-pressed", done ? "true" : "false")
                            .attr(
                              "aria-disabled",
                              doneAvailable(state, config.authored)
                                ? undefined
                                : "true",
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

// A phone stops counting taps as a double one before a slow double tap ends, so a
// finger's is timed here. It is long because an answer cleared by mistake goes unseen,
// while one that didn't clear is only pressed again.
const DOUBLE_TAP_MS = 1000;

/** What the group hears on its own `<lf-options>` that its view's handlers can't take. */
const ShowChoice = Mount.makeStream(
  "ShowChoice",
  { args: { onPage: Schema.Boolean } },
  (host: HTMLElement, { onPage }) =>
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
            focusDestination(option, "press");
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
  // What the question was answered with: the picked options' names in the group's order,
  // then the user's own words.
  answerWords(value: unknown, source: unknown, state: WidgetState, get) {
    if (!isSourceElement(source)) return "";
    const picked = new Set(choiceIds(value));
    const chosen = authoredOptionsOf(source.children).filter((option) =>
      picked.has(option.attrs.id ?? ""),
    );
    if (chosen.length < picked.size) return "";
    return (
      joinInline(
        [
          ...chosen.map(
            (option) => optionLabel(get, option) || (option.attrs.id ?? ""),
          ),
          ...ownWords(state).map(ownName),
        ],
        ", ",
      ) || "No options selected"
    );
  },
  // Whether the group's question is answered: a Done that sent the picks as they stand
  // where the group takes several options, otherwise a pick the user made.
  answered(state: WidgetState, source: unknown) {
    if (!isSourceElement(source)) return false;
    if (Object.hasOwn(source.attrs, "multiple"))
      return doneStands(state, authoredOptionsOf(source.children));
    const choose = state.choose;
    return Boolean(
      choose &&
      "action" in choose &&
      choose.action &&
      (choiceIds(choose.value).length || ownWords(state).length),
    );
  },
});
