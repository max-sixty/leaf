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
 * - The group draws every authored child from `props.children` inside a
 *   `[data-lf-authored]` wrapper, decorating each `<lf-option>` via `OptionItem`
 *   (`option-face.ts`) with `selected`, `hidden="until-found"`, key badge, mark
 *   (`OptionMark`), and § reference, and appending user-added options (`AddedOptionItem`)
 *   after the authored ones.
 * - `choice` output is reported to `WidgetOutput` (which `Seat` publishes to `Output`),
 *   and `settledOpen` is kept in `Kept`.
 * - `ShowChoice` listens on the host `<lf-options>` for clicks on option bodies,
 *   `--choose` invoker commands, and `beforematch` reveals on collapsed options. */
import {
  Atom,
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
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
  readAtom,
  readObligations,
  scrollIntoView,
  sourceById,
} from "/runtime/widget-api.js";
import {
  Contribute,
  defineWidget,
  drawSource,
  Kept,
  RecordAction,
  sourceText,
  TakeBack,
  WidgetOutput,
  widgetProps,
  type DrawnKeys,
  type DrawnRoute,
  type SourceElement,
  type SourceNode,
  type WidgetState,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { renderedWords } from "/runtime/lib/markdown.js";
import { labelWords } from "/runtime/lib/words.js";
import { AddField, addedWordsHtml } from "./lf-options-addition.js";
import {
  AddedOptionItem,
  drawn,
  groupOf,
  KeyBadge,
  markOf,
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

// Whether the page asks the user the group's question now, as the log reads it and this
// tab's own gestures leave it.
const asking = (id: string): boolean => {
  const record = readObligations(readAtom).byId.get(`widget:${id}`);
  return record !== undefined && record.state !== "done";
};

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

const optionLabel = (get: typeof readAtom, option: SourceElement): string =>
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

type GroupRef = Readonly<{ target: string; text: string }>;
type GroupFacts = Readonly<{
  changes: number;
  refs: Readonly<Record<string, GroupRef>>;
}>;
const EMPTY_REFS: Readonly<Record<string, GroupRef>> = Object.freeze({});
const EMPTY_FACTS: GroupFacts = Object.freeze({ changes: 0, refs: EMPTY_REFS });
const EMPTY_FACTS_ATOM = Atom.make<GroupFacts>(EMPTY_FACTS);

// Reactive page facts needed only when a group is `settled` (comparison change count) or
// has options pointing at >1 distinct `for="..."` target blocks. Returns a shared zero-
// subscription constant atom for ordinary groups.
const GroupPageFacts = UiAtom.family(
  (key: string) => {
    if (!key) return EMPTY_FACTS_ATOM;
    const [id = "", settledFlag = "0", targetsKey = ""] = key.split("\0");
    return Atom.make((get): GroupFacts => {
      const changes = settledFlag === "1" && id ? comparisonChanges(get, id).length : 0;
      if (!targetsKey) return { changes, refs: EMPTY_REFS };
      const refs: Record<string, GroupRef> = {};
      for (const target of targetsKey.split(",")) {
        if (!target || refs[target]) continue;
        const block = sourceById(get, target) as SourceElement | undefined;
        refs[target] = {
          target,
          text: `§ ${nameOf(get, block) || addressableWord(block) || target}`,
        };
      }
      return { changes, refs };
    });
  },
  { name: "Options.pageFacts" },
);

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

const factsKeyFor = (props: OptionsProps): string => {
  const config = groupConfig(props);
  if (!config.settled && !config.forTargets.length) return "";
  return `${config.id}\0${config.settled ? "1" : "0"}\0${config.forTargets.join(",")}`;
};

type OptionEntry = Readonly<{
  id: string;
  label: string;
  name: string;
  value: string;
  recommended: boolean;
  selected: boolean;
  ref: GroupRef | null;
}>;

const allOptions = (
  props: OptionsProps,
  refs: Readonly<Record<string, GroupRef>> = EMPTY_REFS,
): OptionEntry[] => {
  const { authored } = groupConfig(props);
  const authoredEntries: OptionEntry[] = authored.map((option) => {
    const id = option.attrs.id ?? "";
    const text = optionLabel(readAtom, option);
    const target = option.attrs.for;
    return {
      id,
      label: text,
      name: text || id,
      value: optionValue(option),
      recommended: Object.hasOwn(option.attrs, "recommended"),
      selected: Object.hasOwn(option.attrs, "selected"),
      ref: target ? (refs[target] ?? null) : null,
    };
  });
  const addedEntries: OptionEntry[] = additions(props.state)
    .filter(({ id }) => !authoredEntries.some((o) => o.id === id))
    .map(({ id, text }) => {
      const words = addedWords(text);
      return {
        id,
        label: words,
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
type ChoiceOutput = ReturnType<typeof choiceOutput>;

const identitiesOf = (config: GroupConfig, optionIds: readonly string[]) =>
  config.choosable
    ? [
        ...optionIds.map((id) => `choose:${id}`),
        ...(config.offered ? ["write"] : []),
        ...(config.multiple ? ["done"] : []),
      ]
    : [];

const AnotherForm = Html.ref("Options.another", "form");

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

// The group's keys: one `option.choose` capability row whose routes bind digits 1–9 to
// each option, another option, and Done, and which the obligation view forwards. The
// command reference collapses it to one `1–9 Choose an option` row
// (`runFromCommandReference: false`) so several option groups on a page never accrue
// per-option rows. Each mark and key badge stands in its option's own view, and the add
// field, Done and their badges in the group's, so each route names its control and badge
// by selector there.
const groupKeys = (
  config: GroupConfig,
  state: WidgetState | undefined,
  identities: readonly string[],
  faces: readonly DrawnOption[],
): DrawnKeys<OptionsMessage> => {
  const { id, offered, multiple, choosable } = config;
  const group = `#${CSS.escape(id)}`;
  const numbers = new Map(identities.map((identity, index) => [identity, index + 1]));
  const digit = (identity: string) => {
    const number = numbers.get(identity) ?? 0;
    return number > 0 && number <= 9 ? [String(number)] : [];
  };
  const choosing = available(state, "choose");
  if (!choosable) return { title: SECTION, rows: [] };
  const routes: DrawnRoute<OptionsMessage>[] = [
    ...faces.map(({ id: optId, title, description, recommended }) => ({
      id: `option.choose-${optId}`,
      contextKeys: digit(`choose:${optId}`),
      control: drawn(".lf-pick[role=checkbox]", `#${CSS.escape(optId)}`),
      decision: true,
      bindingBadge: drawn(".lf-key-badge", `#${CSS.escape(optId)}`),
      title,
      description,
      recommended,
      when: choosing,
      message: OptionsMessage.Picked({ id: optId }),
    })),
    ...(offered
      ? [
          {
            id: "option.write",
            contextKeys: digit("write"),
            control: drawn(".lf-another leaf-text", group),
            decision: true,
            bindingBadge: drawn(".lf-another > .lf-key-badge", group),
            title: "Another option",
            when: choosing,
            message: OptionsMessage.ReachedAnother(),
          },
        ]
      : []),
    ...(multiple
      ? [
          // Done is the view's own button, which its digit presses. The view holds the
          // options, and a group nested in one draws a Done of its own before this one,
          // so the route names the Done outside the outlet.
          {
            id: "option.done",
            contextKeys: digit("done"),
            control: drawn(".lf-done", group),
            decision: true,
            commits: true,
            bindingBadge: drawn("lf-options-done .lf-key-badge", group),
            title: "Done",
            description: isAnswered(state)
              ? "Take back Done and keep choosing"
              : "Finish choosing options",
            when: doneAvailable(state),
          },
        ]
      : []),
  ];
  return {
    title: SECTION,
    rows: routes.length
      ? [
          {
            id: "option.choose",
            label: "1–9",
            title: "Choose an option",
            description: "Pick an option, add another, or mark Done",
            runFromCommandReference: false,
            routes,
          },
        ]
      : [],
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
  readonly face: Face;
}

interface ShowArgs {
  readonly added: readonly { id: string; text: string }[];
  readonly collapsed: boolean;
  readonly numbered: boolean;
  readonly canChoose: boolean;
  readonly fresh: readonly string[];
  readonly choice: ChoiceOutput;
}

const renderGroupChildren = (
  h: Html.H<OptionsMessage>,
  children: readonly SourceNode[],
  added: readonly { id: string; text: string }[],
  groupId: string,
  offered: boolean,
  faceById: ReadonlyMap<string, Face>,
  collapsed: boolean,
) => [
  ...children.map((child) => {
    if (typeof child === "string") return child;
    if (isSourceOption(child)) {
      const face = faceById.get(child.attrs.id ?? "");
      if (face)
        return OptionItem(h, {
          node: child,
          groupId,
          offered,
          face,
          collapsed,
        });
    }
    return drawSource(h, child);
  }),
  ...added.flatMap(({ id, text }) => {
    const face = faceById.get(id);
    if (!face) return [];
    return [
      AddedOptionItem(h, {
        id,
        wordsHtml: addedWordsHtml(text),
        groupId,
        offered,
        face,
        collapsed,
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
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (_model, props) => {
        const options = allOptions(props);
        const picked = new Set(pickedIds(props, options));
        return {
          choice: choiceOutput(options, picked, available(props.state, "choose")),
        };
      },
    },
    facts: {
      provider: GroupPageFacts,
      select: (_model, props) => factsKeyFor(props),
    },
  },
}).make({
  init: ($) => {
    const config = groupConfig($.props);
    return {
      open: $.props.kept?.settledOpen === true,
      chose: null,
      numbered: identitiesOf(
        config,
        config.authored.map((option) => option.attrs.id ?? ""),
      ),
    };
  },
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
      const options = allOptions($.props);
      const option = options.find((o) => o.id === id);
      if (!option) return $.model;
      const was = pickedIds($.props, options);
      const next = config.multiple ? was.filter((picked) => picked !== id) : [];
      // While a single choice's question is asked, a press on the pick it shows answers
      // with that pick rather than taking it back: a version that asks again keeps the
      // user's pick, as an authored default is shown picked.
      const dropped = was.includes(id) && (config.multiple || !asking(config.id));
      if (!dropped) next.push(id);
      const says = !next.length
        ? "Cleared selection"
        : dropped
          ? `Dropped “${option.name}”`
          : `Chose “${option.name}”`;
      return $.evolve({ chose: next }).run(choose(next, says));
    },
    Asked: ($, { value, words }) => {
      const config = groupConfig($.props);
      if (!config.choosable || !available($.props.state, "choose")) return $.model;
      const ids = allOptions($.props)
        .filter((option) => option.value === value)
        .map((option) => option.id);
      return $.run(choose(ids, words));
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
    Revealed: ($) => {
      if ($.model.open) return $.model;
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
    const { changes, refs } = h.reads.facts;
    const options = allOptions(props, refs);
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
      return {
        id: option.id,
        title: option.name,
        description: choiceDescription(authored[index]),
        recommended: option.recommended,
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
    const choice = choiceOutput(options, picked, canChoose);
    const numbered = new Set(model.numbered);
    const fresh = identitiesOf(
      config,
      faces.map(({ id }) => id),
    ).filter((identity) => !numbered.has(identity));
    const identities = [...model.numbered, ...fresh];
    const added = additions(state);
    const authoredIds = authored.map((option) => option.attrs.id ?? "").filter(Boolean);
    const showArgs: ShowArgs = {
      added,
      collapsed,
      numbered: choosable,
      canChoose,
      fresh,
      choice,
    };

    return h.div
      .attr("data-lf-gen", "1")
      .style({ display: "contents" })
      .attr("data-lf-form", form)
      .onMount(Contribute({ keys: groupKeys(config, state, identities, faces) }))
      .children(
        settled
          ? SettledRow(h, {
              open,
              controls: options.map((option) => option.id),
              names: options
                .filter((option) => picked.has(option.id))
                .map((option) => option.label)
                .filter(Boolean),
              changes,
              toggled: OptionsMessage.ToggledSettled(),
            })
          : null,
        h.div
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .onMount(ShowChoice({ show: showArgs }))
          .children(
            renderGroupChildren(
              h,
              props.children ?? [],
              added,
              groupId,
              offered,
              faceById,
              collapsed,
            ),
          ),
        offered
          ? h.form
              .ref(AnotherForm)
              .attrs(offerAttributes("form", "lf-another"))
              .attr("part", "cell another")
              .attr("data-lf-form", form)
              .attr("hidden", collapsed ? "" : undefined)
              .onMount(
                AddField({
                  picked: [...picked],
                  chose: model.chose,
                  added: added.map(({ id }) => id),
                  authoredIds,
                  multiple,
                  canChoose,
                  canAdd,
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
              .attr("hidden", collapsed ? "" : undefined)
              .children(
                actionPress(
                  h,
                  "commit",
                  "lf-done",
                  undefined,
                  { key: "lf-done" },
                  (press) =>
                    press
                      .attr(
                        "aria-label",
                        answered
                          ? "Take back Done: reopen these options"
                          : "Done: these picks are complete",
                      )
                      .attr("aria-pressed", answered ? "true" : "false")
                      .attr("aria-disabled", doneAvailable(state) ? undefined : "true")
                      .on("click", OptionsMessage.PressedDone())
                      .children("Done", KeyBadge(h)),
                ),
              )
          : null,
      );
  },
});

/** What the group does beside its view, kept by the Mount around its options. */
class GroupLight {
  host: HTMLElement;
  send: (message: OptionsMessage) => void;
  args: ShowArgs | null = null;

  constructor(host: HTMLElement, send: (message: OptionsMessage) => void) {
    this.host = host;
    this.send = send;
    host.addEventListener("click", this.#click);
    host.addEventListener("command", this.#command);
    host.addEventListener("beforematch", this.#reveal, true);
  }

  close() {
    this.host.removeEventListener("click", this.#click);
    this.host.removeEventListener("command", this.#command);
    this.host.removeEventListener("beforematch", this.#reveal, true);
  }

  show(args: ShowArgs) {
    this.args = args;
    if (args.fresh.length) this.send(OptionsMessage.Numbered({ ids: args.fresh }));
  }

  #click = (event: MouseEvent) => {
    const target = event.target;
    if (!this.args?.numbered || !this.args.canChoose || !(target instanceof Element))
      return;
    const option = target.closest("lf-option");
    if (!option || groupOf(option) !== this.host) return;
    const aimed = aimedAt(event, option);
    if (aimed !== option && aimed !== markOf(option)) return;
    event.preventDefault();
    this.send(OptionsMessage.Picked({ id: option.id }));
  };

  #command = (event: Event) => {
    const { command, source } = event as CommandEvent;
    if (command !== "--choose") return;
    const choice = this.args?.choice;
    const matches = (choice?.options ?? []).filter(
      (option) => source instanceof HTMLButtonElement && option.value === source.value,
    );
    if (
      !(source instanceof HTMLButtonElement) ||
      !choice ||
      choice.disabled ||
      matches.length !== (source.value ? 1 : 0)
    )
      return event.preventDefault();
    this.send(
      OptionsMessage.Asked({
        value: source.value,
        words: source.textContent?.trim() ?? "",
      }),
    );
  };

  #reveal = () => {
    if (this.args?.collapsed) this.send(OptionsMessage.Revealed());
  };
}

const ShowChoice = Mount.makeStream(
  "ShowChoice",
  { args: { show: Schema.Unknown } },
  (node: Element, { show }, changes) =>
    Stream.callback<OptionsMessage>((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-options") as HTMLElement;
        const light = new GroupLight(host, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        light.show(show as ShowArgs);
        yield* Effect.addFinalizer(() => Effect.sync(() => light.close()));
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => light.show(next.show as ShowArgs)),
        );
      }),
    ),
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
  answerWords(value: unknown, source: unknown, state: WidgetState) {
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
          (option) => optionLabel(readAtom, option) || (option.attrs.id ?? ""),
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
