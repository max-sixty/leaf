/* lf-open-items: interactive ledger across Decisions, Recommended, In progress,
 * reversible Calls, optional Proposals, and Done.
 *
 * Questions, Tasks, and Done read from `Work`. Authored `<lf-open-item>`
 * children supply only what core does not model (`call`, `proposal`, and external
 * `done`). A single-choice `<lf-options>` with one `.lf-recommended` option surfaces
 * under Recommended with a `command="--set"` button.
 *
 * Dismissals are two sets, because `invalidated` reaches only elements. `dismiss`
 * holds the ids of dismissed `<lf-open-item>`s. `clear` holds ended `Work` rows as
 * `<id>@<eventId>`, so a re-answer or re-run shows again. Dismissing both kinds at
 * once records two events and takes two undos. Take up and Reverse record a
 * `task: true` `act` action that opens a task and moves the item into In progress. */
import {
  Atom,
  Command,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
  type View,
} from "/vendor/effect-ui.js";
import {
  AgentName,
  type WidgetComponent,
  renderHost,
  renderSource,
  Focus,
  Kept,
  Navigate,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  UndoAction,
  widgetContract,
  OpenThread,
  Threads,
  nameOf,
  sourceById,
  Work,
} from "/runtime/leaf.js";
import type { LfOpenItems } from "../registry.js";
import { buttonView, buttonAttributes, radioGroup } from "/runtime/lib/controls.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import {
  renderInline,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { statusSvg, type StatusMark } from "/runtime/lib/status-mark.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { labelWords } from "/runtime/lib/text-format.js";
import {
  describeTaskRow,
  gatingTasks,
  goalNames,
  isWaitingWidget,
  promptAction,
  questionContext,
  type Item,
} from "./plan.js";

const CATEGORIES = [
  "decision",
  "recommended",
  "doing",
  "call",
  "proposal",
  "done",
] as const;
type Category = (typeof CATEGORIES)[number];
const FilterValue = Schema.Literals(["all", ...CATEGORIES]);
type FilterValue = typeof FilterValue.Type;
type AuthoredKind = "call" | "proposal" | "done";
type ActKind = "take" | "reverse";

const CATEGORY_LABEL: Record<Category, string> = {
  decision: "Decisions",
  recommended: "Recommended",
  doing: "In progress",
  call: "Calls",
  proposal: "Proposals",
  done: "Done",
};

const FILTER_LABEL: Record<Category, string> = {
  decision: "Decisions",
  recommended: "Recs",
  doing: "In progress",
  call: "Calls",
  proposal: "Proposals",
  done: "Done",
};

const isFilter = Schema.is(FilterValue);

const OpenItemsKept = Kept.atom({
  key: "filter",
  schema: FilterValue,
  defaultValue: () => "all" as const,
});

const isAuthoredItem = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && node.tag === "lf-open-item";

const hasClass = (node: SourceElement, className: string): boolean =>
  Boolean(node.attrs.class?.split(/\s+/).includes(className));

const containsClass = (node: SourceNode, className: string): boolean =>
  typeof node !== "string" &&
  node.tag !== "lf-options" &&
  (hasClass(node, className) ||
    node.children.some((child) => containsClass(child, className)));

function optionSummary(option: SourceElement): Inline | null {
  let titled = false;
  const nodes: SourceNode[] = [];
  for (const child of option.children) {
    if (typeof child === "string") {
      if (titled || child.trim()) nodes.push(child);
    } else if (child.tag === "small" && !titled) {
      continue;
    } else if (!titled && child.tag === "strong") {
      titled = true;
    } else if (
      child.tag === "p" &&
      nodes.every((n) => typeof n === "string" && !n.trim())
    ) {
      return sourceInline(child);
    } else if (
      child.tag === "details" ||
      child.tag === "figure" ||
      child.tag === "svg"
    ) {
      break;
    } else {
      nodes.push(child);
    }
  }
  const inline = sourceInline(nodes);
  return inlineText(inline).trim() ? inline : null;
}

type RecommendedPick = Readonly<{
  optionsId: string;
  value: string;
  label: string;
  summary: Inline | null;
}>;

function recommendedPickOf(
  get: Parameters<typeof sourceById>[0],
  item: Item,
): RecommendedPick | null {
  if (item.source.kind !== "widget" || item.thread !== null) return null;
  const node = sourceById(get, item.source.id);
  if (
    !node ||
    node.tag !== "lf-options" ||
    Object.hasOwn(node.attrs, "multiple") ||
    Object.hasOwn(node.attrs, "settled")
  )
    return null;
  const options = node.children.filter(
    (child): child is SourceElement =>
      typeof child !== "string" && child.tag === "lf-option",
  );
  const advised = options.filter(
    (option) =>
      hasClass(option, "lf-recommended") ||
      option.children.some((child) => containsClass(child, "lf-recommended")),
  );
  if (advised.length !== 1) return null;
  const picked = advised[0]!;
  const value = picked.attrs.value || picked.attrs.id || "";
  if (
    !value ||
    options.filter((o) => (o.attrs.value || o.attrs.id || "") === value).length !== 1
  )
    return null;
  const label = picked.attrs.label || labelWords(sourceText(picked));
  return label
    ? { optionsId: item.source.id, value, label, summary: optionSummary(picked) }
    : null;
}

function promptSummary(
  get: Parameters<typeof sourceById>[0],
  item: Item,
): Inline | null {
  const node = item.prompt.target ? sourceById(get, item.prompt.target) : null;
  const paragraph = node?.children.find(
    (child): child is SourceElement => typeof child !== "string" && child.tag === "p",
  );
  if (!paragraph) return null;
  const inline = sourceInline(paragraph);
  return inlineText(inline).trim() ? inline : null;
}

type QuestionEntry = Readonly<{
  kind: "decision" | "recommended";
  id: string;
  title: Inline;
  context: Inline | null;
  summary: Inline | null;
  action: string;
  rec: RecommendedPick | null;
  thread: string | null;
  message: string | null;
}>;

type WorkRowEntry = ReturnType<typeof describeTaskRow> &
  Readonly<{ dismissKey: string; isQuestion: boolean }>;

type AuthoredEntry = Readonly<{
  node: SourceElement;
  id: string;
  kind: AuthoredKind;
  label: string;
  forId: string | null;
}>;

const WorkReading = UiAtom.share(
  Atom.make((get) => {
    const agent = get(AgentName.atom);
    const { phase, work, unanswered } = get(Work.atom);
    const goals = get(goalNames);
    const gates = get(gatingTasks);
    const topics = new Map(get(Threads.atom).threads.map((t) => [t.id, t.title]));

    const decisions: QuestionEntry[] = [];
    const recommended: QuestionEntry[] = [];
    for (const group of work.questions) {
      for (const item of group) {
        const rec = recommendedPickOf(get, item);
        const entry: QuestionEntry = {
          kind: rec ? "recommended" : "decision",
          id: item.id,
          title: nameOf(get, item),
          context: questionContext(get, item, goals, topics),
          summary: rec?.summary ?? promptSummary(get, item),
          action: promptAction(item.source),
          rec,
          thread: item.thread,
          message: item.message,
        };
        (rec ? recommended : decisions).push(entry);
      }
    }

    const tasks: WorkRowEntry[] = work.tasks.map((row) => ({
      ...describeTaskRow(get, row),
      dismissKey: row.record.id,
      isQuestion: false,
    }));
    // A widget answer whose agent task is still open lives once, in In progress.
    const openTaskQuestionIds = new Set(
      work.tasks.flatMap((row) => (row.question ? [row.question.id] : [])),
    );
    const waitingQuestions = unanswered.filter(isWaitingWidget).map((item) => {
      const taskList = gates.open.get(item.id);
      return {
        id: item.id,
        title: nameOf(get, item),
        detail: taskList ? joinInline(taskList, " · ") : null,
        status: `Waiting on ${agent}`,
        standing: "agent" as StatusMark,
        thread: item.thread,
        message: item.message,
      };
    });
    const doneQuestions: WorkRowEntry[] = work.answered
      // An answer on its way may yet become a task, which the server's reading says.
      .filter(
        ({ id, answer }) => answer?.event !== null && !openTaskQuestionIds.has(id),
      )
      .map((question) => {
        const answerEvent = question.answer?.event;
        const dropped = question.outcome === "dropped";
        return {
          id: question.id,
          dismissKey: `${question.id}@${answerEvent?.id ?? "ended"}`,
          title: nameOf(get, question),
          answer: question.answer?.summary ?? "",
          detail: null,
          status: dropped ? "Dropped" : "Answered",
          voice: undefined,
          standing: (dropped ? "dropped" : "done") as StatusMark,
          tone: undefined,
          time: answerEvent?.ts,
          thread: question.thread,
          message: answerEvent?.id ?? question.message,
          linked:
            question.thread !== null ||
            (question.source.kind === "widget" &&
              Boolean(sourceById(get, question.source.id))),
          isQuestion: true,
        };
      });
    const doneTasks: WorkRowEntry[] = work.finished.map((row) => ({
      ...describeTaskRow(get, row),
      dismissKey: `${row.record.id}@${row.record.end?.event?.id ?? row.record.answer?.event?.id ?? "ended"}`,
      isQuestion: false,
    }));

    return {
      phase,
      decisions,
      recommended,
      tasks,
      waitingQuestions,
      doneRecords: [...doneQuestions, ...doneTasks],
    };
  }),
  { name: "OpenItems.reading" },
);

const ForLabelsOf = UiAtom.family(
  Atom.family((widgetId: string) =>
    Atom.make((get) => {
      const out: Record<string, Inline> = {};
      const host = widgetId ? sourceById(get, widgetId) : null;
      for (const node of (host?.children ?? []).filter(isAuthoredItem)) {
        const ref = node.attrs.for;
        if (ref && !(ref in out)) out[ref] = nameOf(get, ref);
      }
      return out;
    }),
  ),
  { name: "OpenItems.forLabels" },
);

const OpenItemsRoot = Renderer.ref<HTMLElement>("OpenItems.root");

const FocusAfter = Command.make(
  "OpenItemsFocusAfter",
  { args: { target: Schema.String } },
  ({ target }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(OpenItemsRoot));
      if (!root) return;
      nextRender(() => {
        const el =
          root.querySelector<HTMLElement>(
            `[data-lf-oi-focus="${CSS.escape(target)}"]`,
          ) ??
          root.querySelector<HTMLElement>(".lf-oi-dismissed > summary") ??
          root.querySelector<HTMLElement>("button:not(:disabled)");
        if (el) Focus.to(el, "return");
      });
    }),
);

const ItemRef = Schema.Struct({
  item: Schema.String,
  label: Schema.String,
});
const Message = UiSchema.TaggedEnum({
  ChangedItems: {},
  SetFilter: { filter: Schema.String },
  OpenWork: { id: Schema.String },
  OpenConv: { thread: Schema.String, message: Schema.NullOr(Schema.String) },
  SetDismissed: {
    items: Schema.Array(ItemRef),
    dismissed: Schema.Boolean,
    focusNext: Schema.String,
  },
  Act: {
    item: Schema.String,
    action: Schema.Literals(["take", "reverse"]),
    label: Schema.String,
    focusNext: Schema.String,
  },
  UndoAct: { item: Schema.String, focusNext: Schema.String },
  TookRec: { focusNext: Schema.String },
});
type Message = typeof Message.Type;

function categoryMark(h: Html.H<Message>, category: Category) {
  if (category === "decision") return symbolSvg(h, "inbox", "lf-oi-symbol");
  if (category === "doing") return symbolSvg(h, "ring", "lf-oi-symbol");
  if (category === "done") return symbolSvg(h, "check", "lf-oi-symbol");
  const svg = h.svg
    .attr("viewBox", "0 0 16 16")
    .attr("aria-hidden", "true")
    .attr("class", "lf-action-symbol lf-oi-symbol")
    .attr("data-lf-symbol", category);
  if (category === "recommended")
    return svg.children(
      h.path
        .attr("d", "M8 2.25 13.75 8 8 13.75 2.25 8Z")
        .attr("fill", "currentColor")
        .attr("stroke", "none"),
    );
  if (category === "call")
    return svg.children(
      h.circle.attr("cx", "8").attr("cy", "8").attr("r", "5.25"),
      h.circle
        .attr("cx", "8")
        .attr("cy", "8")
        .attr("r", "2")
        .attr("fill", "currentColor")
        .attr("stroke", "none"),
    );
  return svg.children(
    h.path
      .attr("d", "M8 1.75 9.5 6.5 14.25 8 9.5 9.5 8 14.25 6.5 9.5 1.75 8 6.5 6.5Z")
      .attr("fill", "currentColor")
      .attr("stroke", "none"),
  );
}

const { props: openItemsProps, RecordAction } = widgetContract<LfOpenItems>();
const OpenItemsProps = Schema.Struct(openItemsProps);
type OpenItemsState = NonNullable<(typeof OpenItemsProps.Type)["state"]>;

/** What stands dismissed: the ids `dismiss` records, and the keys `clear` does. */
const dismissedIn = (
  state: OpenItemsState | undefined,
  verb: "dismiss" | "clear",
): ReadonlySet<string> =>
  new Set(
    verb === "dismiss" ? state?.dismiss?.detail.value : state?.clear?.detail.finished,
  );

const setSummary = (dismissed: boolean, items: readonly (typeof ItemRef.Type)[]) => {
  const verb = dismissed ? "Dismissed" : "Restored";
  return items.length === 1
    ? `${verb} “${items[0]!.label}”`
    : `${verb} ${items.length} items`;
};

const actSays = (action: ActKind, label: string) =>
  `${action === "take" ? "Take up" : "Reverse"}: ${label}`;

const readAuthored = (children: readonly SourceNode[] | undefined) => {
  const items: AuthoredEntry[] = [];
  for (const node of (children ?? []).filter(isAuthoredItem)) {
    const { id, kind, label, for: forId } = node.attrs;
    if (!id || !label || (kind !== "call" && kind !== "proposal" && kind !== "done")) {
      continue;
    }
    items.push({ node, id, kind, label, forId: forId || null });
  }
  return items;
};

/** The items each category holds, those dismissed, and each category's count. */
function ledgerOf(
  { state, children }: typeof OpenItemsProps.Type,
  {
    decisions,
    recommended,
    tasks,
    waitingQuestions,
    doneRecords,
  }: Atom.Type<typeof WorkReading.atom>,
) {
  const dismissedIds = dismissedIn(state, "dismiss");
  const clearedKeys = dismissedIn(state, "clear");
  const actUnits = state?.act?.units ?? {};

  const authored = readAuthored(children);
  const activeCalls: AuthoredEntry[] = [];
  const activeProposals: AuthoredEntry[] = [];
  const activeAuthoredDone: AuthoredEntry[] = [];
  const activeAuthoredDoing: {
    item: AuthoredEntry;
    action: ActKind;
    task: WorkRowEntry | null;
    undoable: boolean;
  }[] = [];
  const authoredFinished: {
    item: AuthoredEntry;
    task: WorkRowEntry | null;
    action: ActKind;
  }[] = [];
  const dismissedAuthored: { item: AuthoredEntry; result: string | null }[] = [];
  const claimedTaskIds = new Set<string>();
  const doneTasksOnly = doneRecords.filter((rec) => !rec.isQuestion);

  const findTaskFor = (list: readonly WorkRowEntry[], eventId: string | undefined) =>
    eventId
      ? list.find((task) => !claimedTaskIds.has(task.id) && task.id === eventId)
      : undefined;

  for (const item of authored) {
    const act = actUnits[item.id];
    const actKind = act?.detail.action ?? null;
    if (dismissedIds.has(item.id)) {
      const doneTask = actKind ? findTaskFor(doneTasksOnly, act?.event) : undefined;
      if (doneTask) claimedTaskIds.add(doneTask.id);
      dismissedAuthored.push({
        item,
        result: doneTask ? (doneTask.status ?? null) : null,
      });
    } else if (actKind && item.kind !== "done") {
      const activeTask = findTaskFor(tasks, act?.event);
      const doneTask = findTaskFor(doneTasksOnly, act?.event);
      if (doneTask) {
        claimedTaskIds.add(doneTask.id);
        authoredFinished.push({ item, task: doneTask, action: actKind });
      } else {
        if (activeTask) claimedTaskIds.add(activeTask.id);
        activeAuthoredDoing.push({
          item,
          action: actKind,
          task: activeTask ?? null,
          undoable: Boolean(act?.undoable),
        });
      }
    } else if (item.kind === "call") {
      activeCalls.push(item);
    } else if (item.kind === "proposal") {
      activeProposals.push(item);
    } else {
      activeAuthoredDone.push(item);
    }
  }

  const unclaimedTasks = tasks.filter((task) => !claimedTaskIds.has(task.id));
  const unclaimedDone = doneRecords.filter((rec) => !claimedTaskIds.has(rec.id));
  const activeDoneRecords = unclaimedDone.filter(
    (rec) => !clearedKeys.has(rec.dismissKey),
  );
  const dismissedDoneRecords = unclaimedDone.filter((rec) =>
    clearedKeys.has(rec.dismissKey),
  );

  const counts: Record<Category, number> = {
    decision: decisions.length,
    recommended: recommended.length,
    doing: unclaimedTasks.length + waitingQuestions.length + activeAuthoredDoing.length,
    call: activeCalls.length,
    proposal: activeProposals.length,
    done:
      activeDoneRecords.length + activeAuthoredDone.length + authoredFinished.length,
  };
  return {
    activeCalls,
    activeProposals,
    activeAuthoredDone,
    activeAuthoredDoing,
    authoredFinished,
    dismissedAuthored,
    unclaimedTasks,
    activeDoneRecords,
    dismissedDoneRecords,
    counts,
  };
}

const focusAfter = (list: readonly string[], index: number, fallback: string) =>
  list[index + 1] ?? list[index - 1] ?? fallback;

const OpenItems = Html.component({
  name: "OpenItems",
  props: OpenItemsProps,
  model: Schema.Null,
  message: Message,
  reads: {
    filter: {
      provider: OpenItemsKept,
      select: (_model, props) => props,
    },
    work: { provider: WorkReading, onChange: () => Message.ChangedItems() },
    refs: {
      provider: ForLabelsOf,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => null,
  onPropsChange: () => Message.ChangedItems(),
  update: {
    // A filter ends with its category's last item, so one that arrives later doesn't
    // hide the rest of the list again. Work that hasn't loaded says nothing of its items.
    ChangedItems: ($) => {
      const { filter, work } = $.reads;
      return filter === "all" ||
        work.phase === "offline" ||
        ledgerOf($.props, work).counts[filter] > 0
        ? $
        : $.run(OpenItemsKept.set($.props, "all"));
    },
    SetFilter: ($, { filter }) => {
      if ($.props.readonly && !$.props.exported) return $;
      const next: FilterValue = isFilter(filter) ? filter : "all";
      return next === $.reads.filter ? $ : $.run(OpenItemsKept.set($.props, next));
    },
    OpenWork: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
    OpenConv: ($, { thread, message }) =>
      $.run(OpenThread.make({ thread, ...(message && { message }) })),
    SetDismissed: ($, { items, dismissed, focusNext }) => {
      const { readonly, state, children } = $.props;
      if (readonly || !state?.dismiss?.available) return $.model;
      const ids = new Set(readAuthored(children).map(({ id }) => id));
      const record = (verb: "dismiss" | "clear", of: typeof items) => {
        if (!of.length) return [];
        const now = dismissedIn(state, verb);
        const keys = new Set(of.map(({ item }) => item));
        const next = [...(dismissed ? now.union(keys) : now.difference(keys))];
        const summary = setSummary(dismissed, of);
        return [
          verb === "dismiss"
            ? RecordAction.make({ verb, detail: { value: next }, summary })
            : RecordAction.make({ verb, detail: { finished: next }, summary }),
        ];
      };
      return $.run(
        ...record(
          "dismiss",
          items.filter(({ item }) => ids.has(item)),
        ),
        ...record(
          "clear",
          items.filter(({ item }) => !ids.has(item)),
        ),
        FocusAfter.make({ target: focusNext }).pipe(Command.asNoop),
      );
    },
    Act: ($, { item, action, label, focusNext }) => {
      if ($.props.readonly || !$.props.state?.act?.available) return $.model;
      return $.run(
        RecordAction.make({
          verb: "act",
          detail: { item, action },
          summary: actSays(action, label),
        }),
        FocusAfter.make({ target: focusNext }).pipe(Command.asNoop),
      );
    },
    UndoAct: ($, { item, focusNext }) => {
      if ($.props.readonly || !$.props.state?.act?.available) return $.model;
      return $.run(
        UndoAction.make({ verb: "act", unit: item }),
        FocusAfter.make({ target: focusNext }).pipe(Command.asNoop),
      );
    },
    TookRec: ($, { focusNext }) =>
      $.run(FocusAfter.make({ target: focusNext }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const { readonly, exported, state, id: widgetId } = h.props;
    // In an exported page the filter and the links to the page's own places still work.
    const quoted = Boolean(readonly && !exported);
    const { phase, decisions, recommended, waitingQuestions } = h.reads.work;
    const forLabels = h.reads.refs;
    const filter = h.reads.filter;
    const canDismiss = Boolean(state?.dismiss?.available);
    const canAct = Boolean(state?.act?.available);
    const {
      activeCalls,
      activeProposals,
      activeAuthoredDone,
      activeAuthoredDoing,
      authoredFinished,
      dismissedAuthored,
      unclaimedTasks,
      activeDoneRecords,
      dismissedDoneRecords,
      counts,
    } = ledgerOf(h.props, h.reads.work);
    const nonEmptyCategories = CATEGORIES.filter((cat) => counts[cat] > 0);
    const totalActive = nonEmptyCategories.reduce((sum, cat) => sum + counts[cat], 0);
    const totalDismissed = dismissedAuthored.length + dismissedDoneRecords.length;
    const activeFilter: FilterValue =
      filter === "all" || counts[filter] > 0 ? filter : "all";
    const shows = (cat: Category) => activeFilter === "all" || activeFilter === cat;
    const needsUser = counts.decision + counts.recommended;

    // ---- Shared row and button builders ----
    type DrawResult = ReturnType<typeof renderSource<Message>>;
    type NodePart =
      | View.Content<Message>
      | DrawResult
      | string
      | null
      | readonly (View.Content<Message> | DrawResult | string | null)[];

    const oiBtn = (
      label: string,
      opts: {
        key?: string;
        focusKey?: string;
        disabled: boolean;
        onClick: Message;
      },
    ) => {
      if (readonly) return null;
      const btn = h.button
        .attrs(buttonAttributes("word", "lf-oi-btn"))
        .attr("data-lf-oi-focus", opts.focusKey)
        .attr("disabled", opts.disabled ? "" : undefined)
        .on("click", opts.onClick)
        .children(label);
      return opts.key ? btn.key(opts.key) : btn;
    };

    const dismissPress = (item: string, label: string, focusNext: string) =>
      readonly
        ? null
        : buttonView(
            h,
            "symbol",
            "lf-oi-symbol-press",
            `Dismiss: ${label}`,
            { key: `dismiss:${item}`, name: "Dismiss", action: "dismiss" },
            (press) =>
              press
                .attr("data-lf-oi-focus", item)
                .attr("disabled", canDismiss ? undefined : "")
                .on(
                  "click",
                  Message.SetDismissed({
                    items: [{ item, label }],
                    dismissed: true,
                    focusNext,
                  }),
                ),
          );

    // A section's heading draws its symbol once. A row draws a mark only for what the
    // heading doesn't say: a task that runs, waits on someone or is held, a failed or
    // dropped result, or the kind of a dismissed item.
    const kindMark = (kind: Category) =>
      h.span
        .class("lf-oi-mark")
        .attr("data-lf-oi-kind", kind)
        .attr("aria-hidden", "true")
        .children(categoryMark(h, kind));
    const statusMark = (standing: StatusMark | undefined) =>
      !standing || standing === "waiting" || standing === "later" || standing === "done"
        ? null
        : h.span
            .class("lf-oi-mark")
            .attr("aria-hidden", "true")
            .children(statusSvg(h, standing));
    type Mark = ReturnType<typeof kindMark> | null;

    const titleLink = (
      title: Inline,
      msg: Message,
      opts?: { focusKey?: string; muted?: boolean },
    ) =>
      h.button
        .attrs(buttonAttributes("inline", "lf-oi-title-link"))
        .attr("data-lf-echo", "")
        .attr("data-lf-hint", opts?.muted ? "" : undefined)
        .attr("data-lf-oi-focus", opts?.focusKey)
        .attr("disabled", quoted ? "" : undefined)
        .on("click", msg)
        .children(renderInline(h, title));

    const drawRow = (opts: {
      key: string;
      state: string;
      kind: Category;
      tone?: string | undefined;
      focusKey?: string;
      onClick?: Message;
      mark?: Mark;
      head: NodePart;
      body?: NodePart;
      actions?: NodePart;
    }) => {
      const holder = opts.onClick
        ? h.button
            .attrs(buttonAttributes("row", "lf-oi-row-btn"))
            .attr("data-lf-echo", "")
            .attr("data-lf-oi-focus", opts.focusKey)
            .attr("disabled", quoted ? "" : undefined)
            .on("click", opts.onClick)
        : h.div.class("lf-oi-row");
      return holder
        .key(opts.key)
        .attr("data-lf-oi-state", opts.state)
        .attr("data-lf-oi-kind", opts.kind)
        .attr("data-lf-tone", opts.tone)
        .children(
          opts.mark ?? null,
          h.span.class("lf-oi-head").children(opts.head),
          opts.body ? h.span.class("lf-oi-body").children(opts.body) : null,
          opts.actions ? h.span.class("lf-oi-actions").children(opts.actions) : null,
        );
    };

    const drawAuthoredItem = (
      item: AuthoredEntry,
      stateAttr: string,
      kind: Category,
      headExtra: NodePart,
      actions: NodePart,
      mark: Mark = null,
    ) => {
      const refLabel = item.forId ? forLabels[item.forId] : null;
      return renderSource(h, item.node, {
        attrs: {
          "data-lf-oi-state": stateAttr,
          "data-lf-oi-kind": kind,
        },
        children: [
          mark && mark.key("mark").attr("data-lf-gen", "1"),
          h.div
            .key("head")
            .class("lf-oi-head")
            .attr("data-lf-gen", "1")
            .children(
              h.span.class("lf-oi-item-title").children(item.label),
              item.forId && refLabel
                ? h.a
                    .class("lf-oi-ref")
                    .attr("href", `#${item.forId}`)
                    .children("§ ", renderInline(h, refLabel))
                : null,
              headExtra,
            ),
          ...item.node.children.map((child) => renderSource(h, child)),
          h.div
            .key("actions")
            .class("lf-oi-actions")
            .attr("data-lf-gen", "1")
            .children(actions),
        ],
      });
    };

    const drawSection = (
      cat: Category,
      rows: readonly (View.Content<Message> | DrawResult | null)[],
      bulk?: { label: string; onClick: Message; focusKey: string } | null,
    ) =>
      rows.length && shows(cat)
        ? h.section
            .key(`sec-${cat}`)
            .class("lf-oi-section")
            .attr("data-lf-oi-kind", cat)
            .attr("aria-labelledby", `${widgetId ?? "open-items"}-${cat}`)
            .children(
              h.div.class("lf-oi-section-head").children(
                h.h3
                  .class("lf-oi-section-title")
                  .attr("id", `${widgetId ?? "open-items"}-${cat}`)
                  .children(
                    kindMark(cat),
                    CATEGORY_LABEL[cat],
                    h.span.class("lf-oi-section-count").children(String(counts[cat])),
                  ),
                bulk
                  ? h.button
                      .key(`bulk-${cat}`)
                      .attrs(buttonAttributes("inline", "lf-oi-bulk"))
                      .attr("data-lf-hint", "")
                      .attr("data-lf-oi-focus", bulk.focusKey)
                      .attr("disabled", canDismiss ? undefined : "")
                      .on("click", bulk.onClick)
                      .children(bulk.label)
                  : null,
              ),
              h.div.class("lf-oi-list").children(rows),
            )
        : null;

    const openMsgFor = (entry: {
      id: string;
      thread: string | null;
      message: string | null;
    }) =>
      entry.thread
        ? Message.OpenConv({ thread: entry.thread, message: entry.message })
        : Message.OpenWork({ id: entry.id });

    const callIds = activeCalls.map((c) => c.id);
    const proposalIds = activeProposals.map((p) => p.id);
    const decisionIds = decisions.map((d) => d.id);
    const recIds = recommended.map((r) => r.id);
    const doneItems = [
      ...activeAuthoredDone.map((d) => ({ item: d.id, label: d.label })),
      ...authoredFinished.map(({ item }) => ({ item: item.id, label: item.label })),
      ...activeDoneRecords.map((r) => ({
        item: r.dismissKey,
        label: inlineText(r.title),
      })),
    ];
    const doneKeys = doneItems.map((entry) => entry.item);
    const allDismissedItems = [
      ...dismissedAuthored.map(({ item }) => ({ item: item.id, label: item.label })),
      ...dismissedDoneRecords.map((rec) => ({
        item: rec.dismissKey,
        label: inlineText(rec.title),
      })),
    ];
    const allDismissedKeys = allDismissedItems.map((entry) => entry.item);
    const drawQuestion = (
      entry: QuestionEntry,
      index: number,
      ids: readonly string[],
    ) => {
      const msg = openMsgFor(entry);
      const rec = entry.rec;
      const focusNext = focusAfter(ids, index, "summary");
      return drawRow({
        key: entry.id,
        state: "open",
        kind: entry.kind,
        ...(rec ? {} : { onClick: msg, focusKey: entry.id }),
        head: [
          rec
            ? titleLink(entry.title, msg, { focusKey: entry.id })
            : h.span.class("lf-oi-item-title").children(renderInline(h, entry.title)),
          entry.context
            ? h.span.class("lf-oi-context").children(renderInline(h, entry.context))
            : null,
        ],
        body: entry.summary ? renderInline(h, entry.summary) : null,
        actions: rec
          ? readonly
            ? h.span.class("lf-oi-take-label").children(rec.label)
            : h.button
                .attrs(buttonAttributes("answer", "lf-oi-take"))
                .attr("commandfor", rec.optionsId)
                .attr("command", "--set")
                .attr("value", rec.value)
                .on("click", Message.TookRec({ focusNext }))
                .children(
                  h.span.class("lf-oi-take-prefix").children("Take:"),
                  h.span.class("lf-oi-take-label").children(rec.label),
                )
          : h.span
              .class("lf-oi-cue")
              .attr("data-lf-oi-kind", "decision")
              .children(
                readonly ? "Open" : entry.action,
                h.span.attr("aria-hidden", "true").children("→"),
              ),
      });
    };

    const bulkAction = (items: readonly (typeof ItemRef.Type)[], focusKey: string) =>
      items.length > 1 && !readonly
        ? {
            label: "Dismiss all",
            focusKey,
            onClick: Message.SetDismissed({
              items,
              dismissed: true,
              focusNext: "dismissed",
            }),
          }
        : null;

    return renderHost(h, (root) =>
      root
        .ref(OpenItemsRoot)
        .attr("role", "region")
        .attr("aria-label", "Open items")
        .children(
          h.div.class("lf-oi-top").children(
            h.div.class("lf-oi-title-row").children(
              h.span.class("lf-oi-heading").children("Open items"),
              h.span
                .class("lf-oi-summary")
                .attr("data-lf-oi-tone", needsUser > 0 ? "decision" : undefined)
                .attr("data-lf-oi-focus", "summary")
                .children(
                  phase === "offline"
                    ? "Couldn’t load page work"
                    : needsUser > 0
                      ? `${needsUser} need you`
                      : counts.doing > 0
                        ? `${counts.doing} in progress`
                        : totalActive > 0
                          ? "Nothing waiting on you"
                          : "All clear",
                ),
            ),
          ),
          nonEmptyCategories.length > 1
            ? radioGroup(h, {
                key: "filters",
                className: "lf-oi-filters",
                optionClass: "lf-oi-filter",
                label: "Filter open items",
                items: ["all" as const, ...nonEmptyCategories],
                value: (item) => item,
                checked: (item) => activeFilter === item,
                disabled: quoted,
                onPick: (item) => Message.SetFilter({ filter: item }),
                render: (button, item) =>
                  item === "all"
                    ? button.children(
                        "All",
                        h.span
                          .class("lf-oi-filter-count")
                          .children(String(totalActive)),
                      )
                    : button.children(
                        kindMark(item),
                        FILTER_LABEL[item],
                        h.span
                          .class("lf-oi-filter-count")
                          .children(String(counts[item])),
                      ),
              })
            : null,
          totalActive === 0
            ? h.p
                .class("lf-oi-clear")
                .children(
                  phase === "offline"
                    ? "Open items couldn’t be loaded."
                    : totalDismissed > 0
                      ? "All clear."
                      : "No open items.",
                )
            : null,
          drawSection(
            "decision",
            decisions.map((entry, idx) => drawQuestion(entry, idx, decisionIds)),
          ),
          drawSection(
            "recommended",
            recommended.map((entry, idx) => drawQuestion(entry, idx, recIds)),
          ),
          drawSection("doing", [
            ...activeAuthoredDoing.map(({ item, action, task, undoable }) =>
              drawAuthoredItem(
                item,
                "doing",
                "doing",
                h.span.class("lf-oi-meta").children(
                  h.span
                    .class("lf-tag lf-oi-act-tag")
                    .attr("data-lf-tone", "accent")
                    .attr("data-lf-oi-act", action)
                    .children(action === "take" ? "Taken up" : "Reversing"),
                  task?.status
                    ? h.span
                        .class("lf-oi-status")
                        .attr("data-lf-voice", task.voice)
                        .children(task.status)
                    : null,
                  task?.time ? h.el("lf-age").attr("datetime", task.time) : null,
                ),
                undoable && !readonly
                  ? buttonView(
                      h,
                      "symbol",
                      "lf-oi-symbol-press",
                      `Undo: ${item.label}`,
                      { key: `undo:${item.id}`, name: "Undo", action: "undo" },
                      (press) =>
                        press
                          .attr("data-lf-oi-focus", `${item.id}-act`)
                          .attr("disabled", canAct ? undefined : "")
                          .on(
                            "click",
                            Message.UndoAct({
                              item: item.id,
                              focusNext: `${item.id}-act`,
                            }),
                          ),
                    )
                  : null,
                statusMark(task?.standing),
              ),
            ),
            ...unclaimedTasks.map((task) => {
              const msg = openMsgFor(task);
              return drawRow({
                key: task.id,
                state: "doing",
                kind: "doing",
                tone: task.tone,
                ...(task.linked ? { onClick: msg } : {}),
                mark: statusMark(task.standing),
                head: [
                  h.span
                    .class("lf-oi-item-title")
                    .children(renderInline(h, task.title)),
                  task.status
                    ? h.span
                        .class("lf-oi-status")
                        .attr("data-lf-voice", task.voice)
                        .children(task.status)
                    : null,
                ],
                body:
                  task.answer || task.detail || task.time
                    ? [
                        task.answer
                          ? h.span
                              .class("lf-oi-answer")
                              .children(renderInline(h, task.answer))
                          : null,
                        task.detail
                          ? h.span
                              .class("lf-oi-detail")
                              .children(renderInline(h, task.detail))
                          : null,
                        task.time ? h.el("lf-age").attr("datetime", task.time) : null,
                      ]
                    : null,
                actions: task.linked
                  ? h.span
                      .class("lf-oi-cue")
                      .children(
                        "Open",
                        h.span.attr("aria-hidden", "true").children("→"),
                      )
                  : null,
              });
            }),
            ...waitingQuestions.map((entry) => {
              const msg = openMsgFor(entry);
              return drawRow({
                key: entry.id,
                state: "doing",
                kind: "doing",
                onClick: msg,
                mark: statusMark(entry.standing),
                head: [
                  h.span
                    .class("lf-oi-item-title")
                    .children(renderInline(h, entry.title)),
                  h.span.class("lf-oi-status").children(entry.status),
                ],
                body: entry.detail ? renderInline(h, entry.detail) : null,
                actions: h.span
                  .class("lf-oi-cue")
                  .children("Open", h.span.attr("aria-hidden", "true").children("→")),
              });
            }),
          ]),
          drawSection(
            "call",
            activeCalls.map((item, idx) =>
              drawAuthoredItem(item, "open", "call", null, [
                oiBtn("Reverse", {
                  key: "reverse",
                  focusKey: `${item.id}-act`,
                  disabled: !canAct,
                  onClick: Message.Act({
                    item: item.id,
                    action: "reverse",
                    label: item.label,
                    focusNext:
                      focusAfter(callIds, idx, "summary") === "summary"
                        ? "summary"
                        : `${focusAfter(callIds, idx, "summary")}-act`,
                  }),
                }),
                dismissPress(
                  item.id,
                  item.label,
                  focusAfter(callIds, idx, "dismissed"),
                ),
              ]),
            ),
            bulkAction(
              activeCalls.map((c) => ({ item: c.id, label: c.label })),
              "call-bulk",
            ),
          ),
          drawSection(
            "proposal",
            activeProposals.map((item, idx) =>
              drawAuthoredItem(item, "open", "proposal", null, [
                oiBtn("Take up", {
                  key: "take",
                  focusKey: `${item.id}-act`,
                  disabled: !canAct,
                  onClick: Message.Act({
                    item: item.id,
                    action: "take",
                    label: item.label,
                    focusNext:
                      focusAfter(proposalIds, idx, "summary") === "summary"
                        ? "summary"
                        : `${focusAfter(proposalIds, idx, "summary")}-act`,
                  }),
                }),
                dismissPress(
                  item.id,
                  item.label,
                  focusAfter(proposalIds, idx, "dismissed"),
                ),
              ]),
            ),
          ),
          drawSection(
            "done",
            [
              ...activeAuthoredDone.map((item, idx) =>
                drawAuthoredItem(
                  item,
                  "done",
                  "done",
                  null,
                  dismissPress(
                    item.id,
                    item.label,
                    focusAfter(doneKeys, idx, "dismissed"),
                  ),
                ),
              ),
              ...authoredFinished.map(({ item, task, action }, idx) =>
                drawAuthoredItem(
                  item,
                  "done",
                  "done",
                  h.span
                    .class("lf-oi-meta")
                    .children(
                      h.span
                        .class("lf-oi-status")
                        .children(
                          task?.status ??
                            (action === "take" ? "Taken up · Done" : "Reversed · Done"),
                        ),
                      task?.time ? h.el("lf-age").attr("datetime", task.time) : null,
                    ),
                  dismissPress(
                    item.id,
                    item.label,
                    focusAfter(doneKeys, activeAuthoredDone.length + idx, "dismissed"),
                  ),
                  statusMark(task?.standing),
                ),
              ),
              ...activeDoneRecords.map((rec, idx) => {
                const msg = openMsgFor(rec);
                return drawRow({
                  key: rec.dismissKey,
                  state: "done",
                  kind: "done",
                  tone: rec.standing === "failed" ? "failed" : undefined,
                  mark: statusMark(rec.standing),
                  head: rec.linked
                    ? titleLink(rec.title, msg, { muted: true })
                    : h.span
                        .class("lf-oi-item-title")
                        .children(renderInline(h, rec.title)),
                  body: [
                    rec.answer
                      ? h.span
                          .class("lf-oi-answer")
                          .children(renderInline(h, rec.answer))
                      : h.span.class("lf-oi-status").children(rec.status),
                    rec.detail
                      ? h.span
                          .class("lf-oi-detail")
                          .children(renderInline(h, rec.detail))
                      : null,
                    rec.time ? h.el("lf-age").attr("datetime", rec.time) : null,
                  ],
                  actions: dismissPress(
                    rec.dismissKey,
                    inlineText(rec.title),
                    focusAfter(
                      doneKeys,
                      activeAuthoredDone.length + authoredFinished.length + idx,
                      "dismissed",
                    ),
                  ),
                });
              }),
            ],
            bulkAction(doneItems, "done-bulk"),
          ),
          totalDismissed > 0
            ? h.details
                .key("dismissed")
                .class("lf-work-fold lf-oi-dismissed")
                .attr("data-lf-open-key", "dismissed")
                .children(
                  h.summary
                    .class("lf-disclosure-marker lf-oi-dismissed-summary")
                    .attr("data-lf-oi-focus", "dismissed")
                    .children(
                      h.span
                        .class("lf-oi-section-title")
                        .children(
                          "Dismissed",
                          h.span
                            .class("lf-oi-section-count")
                            .children(String(totalDismissed)),
                        ),
                    ),
                  allDismissedItems.length > 1 && !readonly
                    ? h.div.class("lf-oi-dismissed-head").children(
                        h.button
                          .attrs(buttonAttributes("inline", "lf-oi-bulk"))
                          .attr("data-lf-hint", "")
                          .attr("disabled", canDismiss ? undefined : "")
                          .on(
                            "click",
                            Message.SetDismissed({
                              items: allDismissedItems,
                              dismissed: false,
                              focusNext: "summary",
                            }),
                          )
                          .children("Restore all"),
                      )
                    : null,
                  h.div.class("lf-oi-list").children([
                    ...dismissedAuthored.map(({ item, result }, idx) =>
                      drawAuthoredItem(
                        item,
                        "dismissed",
                        item.kind,
                        result ? h.span.class("lf-oi-status").children(result) : null,
                        oiBtn("Restore", {
                          key: "restore",
                          focusKey: item.id,
                          disabled: !canDismiss,
                          onClick: Message.SetDismissed({
                            items: [{ item: item.id, label: item.label }],
                            dismissed: false,
                            focusNext: focusAfter(allDismissedKeys, idx, "summary"),
                          }),
                        }),
                        kindMark(item.kind),
                      ),
                    ),
                    ...dismissedDoneRecords.map((rec, idx) =>
                      drawRow({
                        key: rec.dismissKey,
                        state: "dismissed",
                        kind: "done",
                        tone: rec.standing === "failed" ? "failed" : undefined,
                        mark: statusMark(rec.standing) ?? kindMark("done"),
                        head: [
                          h.span
                            .class("lf-oi-item-title")
                            .children(renderInline(h, rec.title)),
                          rec.answer
                            ? h.span
                                .class("lf-oi-context")
                                .children(renderInline(h, rec.answer))
                            : h.span.class("lf-oi-status").children(rec.status),
                          rec.time
                            ? h.span
                                .class("lf-oi-context")
                                .children(h.el("lf-age").attr("datetime", rec.time))
                            : null,
                        ],
                        actions: oiBtn("Restore", {
                          focusKey: rec.dismissKey,
                          disabled: !canDismiss,
                          onClick: Message.SetDismissed({
                            items: [
                              {
                                item: rec.dismissKey,
                                label: inlineText(rec.title),
                              },
                            ],
                            dismissed: false,
                            focusNext: focusAfter(
                              allDismissedKeys,
                              dismissedAuthored.length + idx,
                              "summary",
                            ),
                          }),
                        }),
                      }),
                    ),
                  ]),
                )
            : null,
        ),
    );
  },
});

export default OpenItems satisfies WidgetComponent;
