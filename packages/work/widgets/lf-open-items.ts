/* lf-open-items: interactive ledger across Decisions, Recommended actions, In progress,
 * reversible Calls, optional Proposals, and Done.
 *
 * One source of truth: Questions, Tasks, and Done read from `readWork(get)` — never
 * duplicated in markup. Authored `<lf-open-item>` children supply only what Leaf's core
 * does not model (`call`, `proposal`, and external `done`). A single-choice `<lf-options>`
 * with exactly one `.lf-recommended` option surfaces under Recommended with a native
 * `command="--choose"` press that records directly on that question.
 *
 * Dismiss records a quiet per-item `dismiss` action (undoable, restorable from Dismissed).
 * Ended `readWork` items key their dismissal by `<id>@<eventId>` so a later re-answer or
 * re-run never hides behind an earlier dismissal; authored items key by `id` so `restated`
 * resets them. Take up and Reverse record a `task: true` `act` action that opens a real
 * task in Tasks and moves the item into In progress until the agent finishes it. */
import type { View } from "effect/ui";
import {
  Atom,
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  Kept,
  Navigate,
  RecordAction,
  type SourceElement,
  type SourceNode,
  sourceInline,
  sourceText,
  UndoAction,
  widgetProps,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import {
  agentName,
  focusDestination,
  nameOf,
  readWork,
  sourceById,
} from "/runtime/widget-api.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import {
  drawInline,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { statusSvg, type StatusMark } from "/runtime/lib/status-mark.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { labelWords } from "/runtime/lib/words.js";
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
type FilterValue = "all" | Category;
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

const isFilter = (value: unknown): value is FilterValue =>
  value === "all" ||
  (typeof value === "string" && (CATEGORIES as readonly string[]).includes(value));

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
    const agent = agentName(get);
    const { phase, work, unanswered } = readWork(get);
    const goals = get(goalNames);
    const gates = get(gatingTasks);
    const topics = new Map(readThreads(get).threads.map((t) => [t.id, t.title]));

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
          action: rec ? "Review" : promptAction(item.source),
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
      .filter((question) => !openTaskQuestionIds.has(question.id))
      .map((question) => {
        const answerEvent = question.answer?.event;
        const dropped = question.outcome === "dropped";
        return {
          id: question.id,
          dismissKey: `${question.id}@${answerEvent?.id ?? "ended"}`,
          title: nameOf(get, question),
          answer: question.answer?.says ?? "",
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
        if (el) focusDestination(el, "return");
      });
    }),
);

const ItemRef = Schema.Struct({ item: Schema.String, label: Schema.String });
const Message = UiSchema.TaggedEnum({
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

const ReportProblems = Mount.makeStream(
  "OpenItemsReportProblems",
  { args: { problems: Schema.Array(Schema.String) } },
  (root: HTMLElement, _initial, changes) =>
    changes.pipe(
      Stream.tap(({ problems }) =>
        Effect.sync(() => {
          for (const problem of problems) reportFailure(root, new Error(problem));
        }),
      ),
      Stream.drain,
    ),
);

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

type UnitEntry = Readonly<{
  detail?: Readonly<Record<string, unknown>> | undefined;
  undoable?: boolean | undefined;
  event?: string | undefined;
}>;

const unitEntries = (
  state: typeof widgetProps.state.Type | undefined,
  verb: "dismiss" | "act",
): Readonly<Record<string, UnitEntry>> => {
  const held = state?.[verb];
  return held && "units" in held
    ? (held.units as Readonly<Record<string, UnitEntry>>)
    : {};
};

const actSays = (action: ActKind, label: string) =>
  `${action === "take" ? "Take up" : "Reverse"}: ${label}`;

const readAuthored = (children: readonly SourceNode[] | undefined) => {
  const items: AuthoredEntry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const node of (children ?? []).filter(isAuthoredItem)) {
    const { id, kind, label, for: forId } = node.attrs;
    if (!id) {
      problems.push(
        "An lf-open-item has no id, so it cannot be dismissed or acted on.",
      );
    } else if (seen.has(id)) {
      problems.push(`Duplicate lf-open-item id “${id}”.`);
    } else if (kind !== "call" && kind !== "proposal" && kind !== "done") {
      problems.push(
        `lf-open-item #${id} must declare kind="call", "proposal", or "done".`,
      );
    } else if (!label) {
      problems.push(`lf-open-item #${id} needs a non-empty label.`);
    } else {
      seen.add(id);
      items.push({ node, id, kind, label, forId: forId || null });
    }
  }
  return { items, problems };
};

const focusAfter = (list: readonly string[], index: number, fallback: string) =>
  list[index + 1] ?? list[index - 1] ?? fallback;

const OpenItems = Html.component({
  name: "OpenItems",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    filter: Schema.String,
  }),
  message: Message,
  reads: {
    work: WorkReading,
    refs: {
      provider: ForLabelsOf,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: ({ props }) => ({
    filter: isFilter(props.kept?.filter) ? props.kept.filter : "all",
  }),
  update: {
    SetFilter: ($, { filter }) => {
      if ($.props.readonly) return $.model;
      const next: FilterValue =
        !isFilter(filter) || (filter !== "all" && filter === $.model.filter)
          ? "all"
          : filter;
      const id = $.props.id;
      return $.evolve({ filter: next }).run(
        ...(id ? [Kept.set({ id, name: "filter", scope: $.props.scope }, next)] : []),
      );
    },
    OpenWork: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
    OpenConv: ($, { thread, message }) =>
      $.run(OpenThread.make({ thread, ...(message && { message }) })),
    SetDismissed: ($, { items, dismissed, focusNext }) => {
      if ($.props.readonly || !$.props.state?.dismiss?.available || !items.length)
        return $.model;
      const verb = dismissed ? "Dismissed" : "Restored";
      return $.run(
        ...items.map(({ item, label }) =>
          RecordAction.make({
            verb: "dismiss",
            detail: { item, dismissed },
            says: `${verb} “${label}”`,
          }).pipe(Command.asNoop),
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
          says: actSays(action, label),
        }).pipe(Command.asNoop),
        FocusAfter.make({ target: focusNext }).pipe(Command.asNoop),
      );
    },
    UndoAct: ($, { item, focusNext }) => {
      if ($.props.readonly || !$.props.state?.act?.available) return $.model;
      return $.run(
        UndoAction.make({ verb: "act", unit: item }).pipe(Command.asNoop),
        FocusAfter.make({ target: focusNext }).pipe(Command.asNoop),
      );
    },
    TookRec: ($, { focusNext }) =>
      $.run(FocusAfter.make({ target: focusNext }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const { readonly, children, state, id: widgetId } = h.props;
    const { phase, decisions, recommended, tasks, waitingQuestions, doneRecords } =
      h.reads.work;
    const forLabels = h.reads.refs;
    const canDismiss = !readonly && Boolean(state?.dismiss?.available);
    const canAct = !readonly && Boolean(state?.act?.available);
    const dismissedUnits = unitEntries(state, "dismiss");
    const actUnits = unitEntries(state, "act");
    const isDismissed = (key: string) =>
      dismissedUnits[key]?.detail?.dismissed === true;

    const { items: authored, problems } = readAuthored(children);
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
      const actKind =
        act?.detail?.action === "take" || act?.detail?.action === "reverse"
          ? act.detail.action
          : null;
      if (isDismissed(item.id)) {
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
      (rec) => !isDismissed(rec.dismissKey),
    );
    const dismissedDoneRecords = unclaimedDone.filter((rec) =>
      isDismissed(rec.dismissKey),
    );

    const counts: Record<Category, number> = {
      decision: decisions.length,
      recommended: recommended.length,
      doing:
        unclaimedTasks.length + waitingQuestions.length + activeAuthoredDoing.length,
      call: activeCalls.length,
      proposal: activeProposals.length,
      done:
        activeDoneRecords.length + activeAuthoredDone.length + authoredFinished.length,
    };
    const nonEmptyCategories = CATEGORIES.filter((cat) => counts[cat] > 0);
    const totalActive = nonEmptyCategories.reduce((sum, cat) => sum + counts[cat], 0);
    const totalDismissed = dismissedAuthored.length + dismissedDoneRecords.length;
    const activeFilter: FilterValue =
      isFilter(model.filter) && (model.filter === "all" || counts[model.filter] > 0)
        ? model.filter
        : "all";
    const shows = (cat: Category) => activeFilter === "all" || activeFilter === cat;
    const needsUser = counts.decision + counts.recommended;

    // ---- Shared row and button builders ----
    type DrawResult = ReturnType<typeof drawSource<Message>>;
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
        action?: "primary" | "dismiss";
        disabled: boolean;
        onClick: Message;
      },
    ) => {
      const btn = h.button
        .attrs(buttonAttributes("word", "lf-oi-btn"))
        .attr("data-lf-oi-action", opts.action)
        .attr("data-lf-oi-focus", opts.focusKey)
        .attr("disabled", opts.disabled ? "" : undefined)
        .on("click", opts.onClick)
        .children(label);
      return opts.key ? btn.key(opts.key) : btn;
    };

    const openLink = (label: string, msg: Message, kind?: Category) =>
      h.button
        .attrs(buttonAttributes("inline", "lf-oi-link"))
        .attr("disabled", readonly ? "" : undefined)
        .on("click", msg)
        .children(
          h.span
            .class("lf-oi-link-text")
            .attr("data-lf-oi-kind", kind)
            .children(label, h.span.attr("aria-hidden", "true").children(" →")),
        );

    const drawRow = (opts: {
      key: string;
      state: string;
      kind: Category;
      tone?: string | undefined;
      mark: NodePart;
      head: NodePart;
      body?: NodePart;
      actions?: NodePart;
    }) =>
      h.div
        .key(opts.key)
        .class("lf-oi-row")
        .attr("data-lf-oi-state", opts.state)
        .attr("data-lf-oi-kind", opts.kind)
        .attr("data-lf-tone", opts.tone)
        .children(
          h.span
            .class("lf-oi-mark")
            .attr("data-lf-oi-kind", opts.tone === "failed" ? undefined : opts.kind)
            .attr("aria-hidden", "true")
            .children(opts.mark),
          h.div.class("lf-oi-head").children(opts.head),
          opts.body ? h.div.class("lf-oi-body").children(opts.body) : null,
          opts.actions ? h.div.class("lf-oi-actions").children(opts.actions) : null,
        );

    const drawAuthoredItem = (
      item: AuthoredEntry,
      stateAttr: string,
      markKind: Category,
      headExtra: NodePart,
      actions: NodePart,
      standing?: StatusMark,
    ) => {
      const refLabel = item.forId ? forLabels[item.forId] : null;
      return drawSource(h, item.node, {
        attrs: { "data-lf-oi-state": stateAttr, "data-lf-oi-kind": markKind },
        children: [
          h.span
            .key("mark")
            .class("lf-oi-mark")
            .attr("data-lf-gen", "1")
            .attr("data-lf-oi-kind", standing === "failed" ? undefined : markKind)
            .attr("aria-hidden", "true")
            .children(standing ? statusSvg(h, standing) : categoryMark(h, markKind)),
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
                    .children("§ ", drawInline(h, refLabel))
                : null,
              headExtra,
            ),
          ...item.node.children.map((child) => drawSource(h, child)),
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
                    h.span
                      .class("lf-oi-mark")
                      .attr("data-lf-oi-kind", cat)
                      .attr("aria-hidden", "true")
                      .children(categoryMark(h, cat)),
                    CATEGORY_LABEL[cat],
                    h.span.class("lf-oi-section-count").children(String(counts[cat])),
                  ),
                bulk
                  ? h.button
                      .key(`bulk-${cat}`)
                      .attrs(buttonAttributes("word", "lf-oi-bulk"))
                      .attr("data-lf-oi-focus", bulk.focusKey)
                      .attr("disabled", !canDismiss ? "" : undefined)
                      .on("click", bulk.onClick)
                      .children(h.span.class("lf-oi-bulk-text").children(bulk.label))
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

    const doneRef = (items: readonly { item: string; label: string }[]) => items;
    const callIds = activeCalls.map((c) => c.id);
    const proposalIds = activeProposals.map((p) => p.id);
    const decisionIds = decisions.map((d) => d.id);
    const recIds = recommended.map((r) => r.id);
    const doneItems = doneRef([
      ...activeAuthoredDone.map((d) => ({ item: d.id, label: d.label })),
      ...authoredFinished.map(({ item }) => ({ item: item.id, label: item.label })),
      ...activeDoneRecords.map((r) => ({
        item: r.dismissKey,
        label: inlineText(r.title),
      })),
    ]);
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
        mark: categoryMark(h, entry.kind),
        head: [
          h.button
            .attrs(buttonAttributes("inline", "lf-oi-title-link"))
            .attr("data-lf-oi-focus", entry.id)
            .attr("disabled", readonly ? "" : undefined)
            .on("click", msg)
            .children(
              h.span.class("lf-oi-item-title").children(drawInline(h, entry.title)),
            ),
          entry.context
            ? h.span.class("lf-oi-context").children("· ", drawInline(h, entry.context))
            : null,
        ],
        body: entry.summary ? drawInline(h, entry.summary) : null,
        actions: [
          rec
            ? h.span.class("lf-oi-take-wrap").children(
                h.span.class("lf-oi-take-hint").children("Take"),
                h.button
                  .attrs(buttonAttributes("answer", "lf-oi-take"))
                  .attr("commandfor", rec.optionsId)
                  .attr("command", "--choose")
                  .attr("value", rec.value)
                  .attr("disabled", readonly ? "" : undefined)
                  .on("click", Message.TookRec({ focusNext }))
                  .children(
                    symbolSvg(h, "check", "lf-oi-take-check"),
                    h.span.class("lf-oi-take-label").children(rec.label),
                  ),
              )
            : null,
          openLink(entry.action, msg, entry.kind),
        ],
      });
    };

    const doneMarkOf = (standing: StatusMark) =>
      standing === "failed" || standing === "dropped"
        ? statusSvg(h, standing)
        : categoryMark(h, "done");

    const bulkAction = (
      items: readonly { item: string; label: string }[],
      focusKey: string,
    ) =>
      items.length > 1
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

    return drawRoot(h, (root) =>
      root
        .ref(OpenItemsRoot)
        .onMount(ReportProblems({ problems }))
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
            ? h.div
                .class("lf-oi-filters")
                .attr("role", "group")
                .attr("aria-label", "Filter open items")
                .children([
                  h.button
                    .key("filter-all")
                    .attrs(buttonAttributes("word", "lf-oi-filter"))
                    .attr("aria-pressed", activeFilter === "all" ? "true" : "false")
                    .attr("disabled", readonly ? "" : undefined)
                    .on("click", Message.SetFilter({ filter: "all" }))
                    .children(
                      "All",
                      h.span.class("lf-oi-filter-count").children(String(totalActive)),
                    ),
                  ...nonEmptyCategories.map((cat) =>
                    h.button
                      .key(`filter-${cat}`)
                      .attrs(buttonAttributes("word", "lf-oi-filter"))
                      .attr("aria-pressed", activeFilter === cat ? "true" : "false")
                      .attr("disabled", readonly ? "" : undefined)
                      .on("click", Message.SetFilter({ filter: cat }))
                      .children(
                        h.span
                          .class("lf-oi-mark")
                          .attr("data-lf-oi-kind", cat)
                          .attr("aria-hidden", "true")
                          .children(categoryMark(h, cat)),
                        FILTER_LABEL[cat],
                        h.span
                          .class("lf-oi-filter-count")
                          .children(String(counts[cat])),
                      ),
                  ),
                ])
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
                undoable
                  ? oiBtn("Undo", {
                      key: "undo",
                      focusKey: `${item.id}-act`,
                      disabled: !canAct,
                      onClick: Message.UndoAct({
                        item: item.id,
                        focusNext: `${item.id}-act`,
                      }),
                    })
                  : null,
                task?.standing ?? "running",
              ),
            ),
            ...unclaimedTasks.map((task) => {
              const msg = openMsgFor(task);
              return drawRow({
                key: task.id,
                state: "doing",
                kind: "doing",
                tone: task.tone,
                mark: statusSvg(h, task.standing),
                head: [
                  task.linked
                    ? h.button
                        .attrs(buttonAttributes("inline", "lf-oi-title-link"))
                        .attr("disabled", readonly ? "" : undefined)
                        .on("click", msg)
                        .children(
                          h.span
                            .class("lf-oi-item-title")
                            .children(drawInline(h, task.title)),
                        )
                    : h.span
                        .class("lf-oi-item-title")
                        .children(drawInline(h, task.title)),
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
                              .children(drawInline(h, task.answer))
                          : null,
                        task.detail
                          ? h.span
                              .class("lf-oi-detail")
                              .children(drawInline(h, task.detail))
                          : null,
                        task.time ? h.el("lf-age").attr("datetime", task.time) : null,
                      ]
                    : null,
                actions: task.linked ? openLink("Open", msg) : null,
              });
            }),
            ...waitingQuestions.map((entry) => {
              const msg = openMsgFor(entry);
              return drawRow({
                key: entry.id,
                state: "doing",
                kind: "doing",
                mark: statusSvg(h, entry.standing),
                head: [
                  h.button
                    .attrs(buttonAttributes("inline", "lf-oi-title-link"))
                    .attr("disabled", readonly ? "" : undefined)
                    .on("click", msg)
                    .children(
                      h.span
                        .class("lf-oi-item-title")
                        .children(drawInline(h, entry.title)),
                    ),
                  h.span.class("lf-oi-status").children(entry.status),
                ],
                body: entry.detail ? drawInline(h, entry.detail) : null,
                actions: openLink("Open", msg),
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
                  action: "primary",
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
                oiBtn("Dismiss", {
                  key: "dismiss",
                  focusKey: item.id,
                  action: "dismiss",
                  disabled: !canDismiss,
                  onClick: Message.SetDismissed({
                    items: [{ item: item.id, label: item.label }],
                    dismissed: true,
                    focusNext: focusAfter(callIds, idx, "dismissed"),
                  }),
                }),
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
                  action: "primary",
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
                oiBtn("Dismiss", {
                  key: "dismiss",
                  focusKey: item.id,
                  action: "dismiss",
                  disabled: !canDismiss,
                  onClick: Message.SetDismissed({
                    items: [{ item: item.id, label: item.label }],
                    dismissed: true,
                    focusNext: focusAfter(proposalIds, idx, "dismissed"),
                  }),
                }),
              ]),
            ),
          ),
          drawSection(
            "done",
            [
              ...activeAuthoredDone.map((item, idx) =>
                drawAuthoredItem(item, "done", "done", null, [
                  oiBtn("Dismiss", {
                    key: "dismiss",
                    focusKey: item.id,
                    action: "dismiss",
                    disabled: !canDismiss,
                    onClick: Message.SetDismissed({
                      items: [{ item: item.id, label: item.label }],
                      dismissed: true,
                      focusNext: focusAfter(doneKeys, idx, "dismissed"),
                    }),
                  }),
                ]),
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
                  [
                    oiBtn("Dismiss", {
                      key: "dismiss",
                      focusKey: item.id,
                      action: "dismiss",
                      disabled: !canDismiss,
                      onClick: Message.SetDismissed({
                        items: [{ item: item.id, label: item.label }],
                        dismissed: true,
                        focusNext: focusAfter(
                          doneKeys,
                          activeAuthoredDone.length + idx,
                          "dismissed",
                        ),
                      }),
                    }),
                  ],
                  task?.standing === "failed" ? "failed" : undefined,
                ),
              ),
              ...activeDoneRecords.map((rec, idx) => {
                const msg = openMsgFor(rec);
                return drawRow({
                  key: rec.dismissKey,
                  state: "done",
                  kind: "done",
                  tone: rec.standing === "failed" ? "failed" : undefined,
                  mark: doneMarkOf(rec.standing),
                  head: rec.linked
                    ? h.button
                        .attrs(buttonAttributes("inline", "lf-oi-title-link"))
                        .attr("disabled", readonly ? "" : undefined)
                        .on("click", msg)
                        .children(
                          h.span
                            .class("lf-oi-item-title")
                            .children(drawInline(h, rec.title)),
                        )
                    : h.span
                        .class("lf-oi-item-title")
                        .children(drawInline(h, rec.title)),
                  body: [
                    rec.answer
                      ? h.span.class("lf-oi-answer").children(drawInline(h, rec.answer))
                      : h.span.class("lf-oi-status").children(rec.status),
                    rec.detail
                      ? h.span.class("lf-oi-detail").children(drawInline(h, rec.detail))
                      : null,
                    rec.time ? h.el("lf-age").attr("datetime", rec.time) : null,
                  ],
                  actions: oiBtn("Dismiss", {
                    focusKey: rec.dismissKey,
                    action: "dismiss",
                    disabled: !canDismiss,
                    onClick: Message.SetDismissed({
                      items: [{ item: rec.dismissKey, label: inlineText(rec.title) }],
                      dismissed: true,
                      focusNext: focusAfter(
                        doneKeys,
                        activeAuthoredDone.length + authoredFinished.length + idx,
                        "dismissed",
                      ),
                    }),
                  }),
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
                  allDismissedItems.length > 1
                    ? h.div.class("lf-oi-dismissed-head").children(
                        oiBtn("Restore all", {
                          disabled: !canDismiss,
                          onClick: Message.SetDismissed({
                            items: allDismissedItems,
                            dismissed: false,
                            focusNext: "summary",
                          }),
                        }),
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
                      ),
                    ),
                    ...dismissedDoneRecords.map((rec, idx) =>
                      drawRow({
                        key: rec.dismissKey,
                        state: "dismissed",
                        kind: "done",
                        tone: rec.standing === "failed" ? "failed" : undefined,
                        mark: doneMarkOf(rec.standing),
                        head: [
                          h.span
                            .class("lf-oi-item-title")
                            .children(drawInline(h, rec.title)),
                          rec.answer
                            ? h.span
                                .class("lf-oi-context")
                                .children("· ", drawInline(h, rec.answer))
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
                              { item: rec.dismissKey, label: inlineText(rec.title) },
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

export default defineWidget("lf-open-items", OpenItems, {
  kept: ["filter"],
});
