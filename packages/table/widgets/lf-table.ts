/* lf-table: one question asked of every row of a table the author wrote.
 *
 * The user comes to rule on the rows: they agree with most of what the agent proposes,
 * change the few that are wrong, say why on some, and send the lot once. A row stands in
 * one of four ways, which the user and the agent both read apart:
 *
 * - `untouched`: the agent's proposal, which the user hasn't pressed;
 * - `confirmed`: the user gave the answer the agent proposes;
 * - `changed`: the user gave another;
 * - `open`: the agent proposed none and the user has given none.
 *
 * So agreeing is a press of its own. A list of ticked boxes can't tell a row the user
 * weighed from one they never read, and people pass wrong proposals more often when an
 * answer arrives filled in. Done sends the untouched rows as untouched, and no control
 * answers several rows at once.
 *
 * Each answer is a column after the author's own, so a row's evidence is read before its
 * proposal, a column of marks shows at a glance the row that breaks a pattern, and the
 * page's `td:nth-child()` rules keep their cells. Where the columns no longer fit, the
 * stylesheet stacks each row and each mark says its answer beside it.
 *
 * Keys. The rows are one Tab stop, and the row the user is on is the place Leaf's own
 * keys act on, so `c` comments on it. Up and Down go between rows, a digit gives the row
 * that answer, and Enter agrees with the row and goes to the next, as Enter does in a
 * spreadsheet, so a row the agent has right costs one key. After the last row, Enter
 * lands on Done. A press on a mark leaves the user on its row, for the same keys.
 *
 * State. `answer` holds each row's ruling by the row's id, so a revision that adds,
 * drops or reorders rows, or changes a proposal, leaves the user's rulings alone, and
 * `restated` on a `<tr>` asks about that row again. `done` carries the whole table as the
 * user sent it, and holds until a row's answer differs from what it says. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  RecordAction,
  type SourceElement,
  type SourceNode,
  sourceText,
  TakeBack,
  type WidgetKeys,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { focusDestination, rowWalk, scrollIntoView } from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";

// ---------- The table as its markup and the user's rulings leave it ----------

type Standing = "untouched" | "confirmed" | "changed" | "open";
type Row = Readonly<{
  id: string;
  name: string;
  proposal: string;
  ruling: string;
  /** The answer the row has now: the user's, else the agent's, else "". */
  answer: string;
  standing: Standing;
}>;
type Answers = Readonly<Record<string, readonly string[]>>;
type Sent = Readonly<{
  answered: Answers;
  changed: readonly string[];
  as_proposed: Answers;
  unanswered: readonly string[];
}>;
type Reading = Readonly<{
  answers: readonly string[];
  table: SourceElement | null;
  /** The row the columns are named in, and their names. */
  head: SourceElement | null;
  columns: readonly string[];
  rows: ReadonlyMap<SourceElement, Row>;
  problems: readonly string[];
}>;

const elements = (nodes: readonly SourceNode[] | undefined): SourceElement[] =>
  (nodes ?? []).filter((node): node is SourceElement => typeof node !== "string");
const words = (node: SourceNode) => sourceText(node).replace(/\s+/gu, " ").trim();
const cellsOf = (row: SourceElement) =>
  elements(row.children).filter(({ tag }) => tag === "td" || tag === "th");
const rowsOf = (section: SourceElement) =>
  elements(section.children).filter(({ tag }) => tag === "tr");

const rulingOf = (state: WidgetState | undefined, id: string): string => {
  const verb = state?.answer;
  const ruling = verb && "units" in verb && verb.units[id]?.detail?.answer;
  return typeof ruling === "string" ? ruling : "";
};

const standingOf = (proposal: string, ruling: string): Standing =>
  ruling
    ? ruling === proposal
      ? "confirmed"
      : "changed"
    : proposal
      ? "untouched"
      : "open";

function read({
  attrs,
  children,
  state,
}: {
  readonly attrs?: Readonly<Record<string, string>> | undefined;
  readonly children?: readonly SourceNode[] | undefined;
  readonly state?: WidgetState | undefined;
}): Reading {
  const problems: string[] = [];
  const answers = (attrs?.answers ?? "")
    .split(",")
    .map((answer) => answer.trim())
    .filter(Boolean);
  if (answers.length < 2)
    problems.push("lf-table's `answers` names two or more, separated by commas");
  const table = elements(children).find(({ tag }) => tag === "table") ?? null;
  if (!table) problems.push("lf-table wraps one <table>");
  const sections = elements(table?.children);
  const head = sections.flatMap((s) => (s.tag === "thead" ? rowsOf(s) : [])).at(-1);
  const rows = new Map<SourceElement, Row>();
  for (const node of sections.flatMap((s) => (s.tag === "tbody" ? rowsOf(s) : []))) {
    const cells = cellsOf(node);
    // A row of one cell names the group of rows under it.
    if (cells.length < 2) continue;
    const { id, "data-answer": proposed = "" } = node.attrs;
    const name = words(cells.find((cell) => cell.attrs.scope === "row") ?? cells[0]!);
    if (!id) {
      problems.push(`The row “${name}” has no id, so it takes no answer`);
      continue;
    }
    if (proposed && !answers.includes(proposed))
      problems.push(`#${id}'s data-answer, “${proposed}”, is none of \`answers\``);
    const proposal = answers.includes(proposed) ? proposed : "";
    const ruling = rulingOf(state, id);
    rows.set(node, {
      id,
      name,
      proposal,
      ruling,
      answer: ruling || proposal,
      standing: standingOf(proposal, ruling),
    });
  }
  return {
    answers,
    table,
    head: head ?? null,
    columns: head ? cellsOf(head).map(words) : [],
    rows,
    problems,
  };
}

const byAnswer = (rows: readonly Row[]): Answers => {
  const held: Record<string, string[]> = {};
  for (const { id, answer } of rows) (held[answer] ??= []).push(id);
  return held;
};
const idsAt = (rows: readonly Row[], at: Standing) =>
  rows.filter(({ standing }) => standing === at).map(({ id }) => id);

/** The table as Done sends it: which rows the user answered, which of those go against
 *  the agent, and which stand as it proposed without their word. */
const toSend = (rows: readonly Row[]): Sent => ({
  answered: byAnswer(rows.filter(({ ruling }) => ruling)),
  changed: idsAt(rows, "changed"),
  as_proposed: byAnswer(rows.filter(({ standing }) => standing === "untouched")),
  unanswered: idsAt(rows, "open"),
});

const sentOf = (state: WidgetState | undefined): Sent | null => {
  const done = state?.done;
  return done && "action" in done && done.action ? (done.detail as Sent) : null;
};

/** Whether what the user sent still says each row's answer. */
const holds = (sent: Sent | null, rows: readonly Row[]): boolean => {
  if (!sent) return false;
  const said = new Map<string, string>();
  for (const held of [sent.answered, sent.as_proposed])
    for (const [answer, ids] of Object.entries(held))
      for (const id of ids) said.set(id, answer);
  return rows.every(({ id, answer }) => (said.get(id) ?? "") === answer);
};

const STANDINGS = [
  ["changed", "changed"],
  ["confirmed", "confirmed"],
  ["untouched", "as proposed"],
  ["open", "without an answer"],
] as const;
const counts = (rows: readonly Row[]) =>
  STANDINGS.map(([standing, says]) => ({
    standing,
    says,
    count: idsAt(rows, standing).length,
  })).filter(({ count }) => count > 0);
const summary = (rows: readonly Row[]) =>
  counts(rows)
    .map(({ count, says }) => `${count} ${says}`)
    .join(", ");

// ---------- Acting on the rows the view drew ----------

const TableRoot = Renderer.ref<HTMLElement>("Table.root");
const ROW = "tr[data-lf-standing]";

/** Goes from the row the user is on where `binding` leads, and past the last to Done. */
const Walk = Command.make(
  "WalkTable",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(TableRoot));
      if (!root) return;
      const rows = () => [...root.querySelectorAll<HTMLElement>(ROW)];
      const from = document.activeElement?.closest<HTMLElement>(ROW) ?? null;
      const done = root.querySelector<HTMLElement>(".lf-table-done");
      if (binding === "Enter" && done && rows().at(-1) === from) {
        focusDestination(done, "move");
        scrollIntoView(done, { block: "nearest" });
        return;
      }
      rowWalk({ id: "table", noun: "Row", rows, from: () => from })(
        binding === "Enter" ? "ArrowDown" : binding,
      );
    }),
);

/** Leaves the user on a row whose mark they pressed, where its keys work. */
const Stand = Command.make(
  "StandOnRow",
  { args: { row: Schema.String } },
  ({ row }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(TableRoot));
      const at = root?.querySelector<HTMLElement>(`#${CSS.escape(row)}`);
      if (at) focusDestination(at, "press");
    }),
);

const TableMessage = UiSchema.TaggedEnum({
  Reached: { row: Schema.String },
  Pressed: { row: Schema.String, answer: Schema.String },
  Numbered: { answer: Schema.String },
  Agreed: {},
  Walked: { binding: Schema.String },
  PressedDone: {},
});
type TableMessage = typeof TableMessage.Type;

/** Hears which row the user is on, and tells the author what in the markup takes no
 *  answer, as the page's `error`s. */
const Attend = Mount.makeStream(
  "AttendTable",
  { args: { problems: Schema.Array(Schema.String) } },
  (root: HTMLElement, _initial, changes) => {
    const said = new Set<string>();
    return Stream.merge(
      listenEvents<TableMessage>((say, signal) => {
        root.addEventListener(
          "focusin",
          ({ target }) => {
            const row = target instanceof Element ? target.closest(ROW) : null;
            if (row && root.contains(row)) say(TableMessage.Reached({ row: row.id }));
          },
          { signal },
        );
      }),
      changes.pipe(
        Stream.tap(({ problems }) =>
          Effect.sync(() => {
            for (const problem of problems) {
              if (said.has(problem)) continue;
              said.add(problem);
              reportFailure(root, new Error(problem));
            }
          }),
        ),
        Stream.drain,
      ),
    );
  },
);

// ---------- The component ----------

const TableProps = Schema.Struct(widgetProps);
type TableProps = typeof TableProps.Type;
const TableModel = Schema.Struct({
  // The row the user last stood on, the table's one Tab stop.
  at: Schema.NullOr(Schema.String),
});

const available = (state: WidgetState | undefined, verb: "answer" | "done") => {
  const held = state?.[verb];
  return Boolean(held?.available || (held && "undoable" in held && held.undoable));
};

// Gives the row `answer`. An answer the user already gave it stands, so a second press or
// key never undoes the first; Undo does that.
const rule = (props: TableProps, id: string, answer: string) => {
  const row = [...read(props).rows.values()].find((each) => each.id === id);
  if (!row || row.ruling === answer || !available(props.state, "answer")) return [];
  return [
    RecordAction.make({
      verb: "answer",
      detail: { row: id, answer },
      says: `${answer}: ${row.name}`,
    }).pipe(Command.asNoop),
  ];
};

const rowKeys = (answers: readonly string[]): DrawnKeys<TableMessage> => ({
  title: "In the table",
  rows: [
    {
      id: "table.agree",
      keys: ["Enter"],
      title: "Agree, and go to the next row",
      travels: true,
      message: TableMessage.Agreed(),
    },
    ...answers.map((answer, index) => ({
      id: `table.answer-${index + 1}`,
      keys: index < 9 ? [String(index + 1)] : [],
      title: answer,
      message: TableMessage.Numbered({ answer }),
    })),
    ...(
      [
        ["table.previous", "ArrowUp", "Previous row"],
        ["table.next", "ArrowDown", "Next row"],
        ["table.first", "Home", "First row"],
        ["table.last", "End", "Last row"],
      ] as const
    ).map(([id, binding, title]) => ({
      id,
      keys: [binding],
      title,
      repeat: binding.startsWith("Arrow"),
      travels: true,
      message: TableMessage.Walked({ binding }),
    })),
  ],
});

const SAYS: Readonly<Record<Standing, string>> = {
  untouched: "proposed",
  confirmed: "confirmed",
  changed: "my change",
  open: "",
};

// One answer's cell on one row.
const Mark = (
  h: Html.H<TableMessage>,
  row: Row,
  answer: string,
  { live, shortcut }: { live: boolean; shortcut: string },
) => {
  const here = row.answer === answer;
  const proposed = row.proposal === answer;
  const says = here ? SAYS[row.standing] : proposed ? "proposed" : "";
  return h.td
    .key(`lf-table:${answer}`)
    .class("lf-table-answer")
    .attr("data-lf-gen", "1")
    .attr("data-lf-standing", here ? row.standing : undefined)
    .children(
      h.button
        .attrs(offerAttributes("button", "lf-table-mark"))
        .attr("role", "radio")
        .attr("aria-checked", here ? "true" : "false")
        .attr("aria-label", `${answer}: ${row.name}${says && `, ${says}`}`)
        .attr("aria-keyshortcuts", shortcut || undefined)
        .attr("aria-disabled", live ? undefined : "true")
        // The keys reach it from its row.
        .attr("tabindex", "-1")
        .attr("data-lf-answer", answer)
        .attr("data-lf-proposed", proposed ? "" : undefined)
        .on("click", TableMessage.Pressed({ row: row.id, answer }))
        .children(
          here && row.ruling ? iconSvg(h, "check", "lf-table-check") : null,
          h.span.class("lf-table-word").children(answer),
        ),
    );
};

const Table = Html.component({
  name: "Table",
  props: TableProps,
  model: TableModel,
  message: TableMessage,
}).make({
  init: () => ({ at: null }),
  update: {
    Reached: ($, { row }) => $.evolve({ at: row }),
    Pressed: ($, { row, answer }) =>
      $.run(...rule($.props, row, answer), Stand.make({ row }).pipe(Command.asNoop)),
    Numbered: ($, { answer }) =>
      $.model.at === null ? $.model : $.run(...rule($.props, $.model.at, answer)),
    Agreed: ($) => {
      const row = [...read($.props).rows.values()].find(({ id }) => id === $.model.at);
      return $.run(
        ...(row?.standing === "untouched"
          ? rule($.props, row.id, row.proposal)
          : []),
        Walk.make({ binding: "Enter" }).pipe(Command.asNoop),
      );
    },
    Walked: ($, { binding }) => $.run(Walk.make({ binding }).pipe(Command.asNoop)),
    PressedDone: ($) => {
      const { state } = $.props;
      if (!available(state, "done")) return $.model;
      const rows = [...read($.props).rows.values()];
      return $.run(
        holds(sentOf(state), rows)
          ? TakeBack.make({ verb: "done" }).pipe(Command.asNoop)
          : RecordAction.make({
              verb: "done",
              detail: toSend(rows),
              says: `Done: ${summary(rows)}`,
            }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, { at }) => {
    const { exhibit, state, children } = h.props;
    const { answers, table, head, columns, rows, problems } = read(h.props);
    const list = [...rows.values()];
    const live = !exhibit && available(state, "answer");
    const done = holds(sentOf(state), list);
    const stop = list.find(({ id }) => id === at) ?? list[0];

    const drawHead = (keys: WidgetKeys, node: SourceElement) =>
      drawSource(h, node, {
        children: [
          ...node.children.map((cell) => drawSource(h, cell)),
          ...answers.map((answer, index) =>
            h.th
              .key(`lf-table:${answer}`)
              .class("lf-table-answer")
              .attr("scope", "col")
              .attr("data-lf-gen", "1")
              .children(
                answer,
                keys.badge(
                  h.kbd.class("lf-key-badge").attr("aria-hidden", "true"),
                  `table.answer-${index + 1}`,
                ),
              ),
          ),
        ],
      });

    const drawRow = (keys: WidgetKeys, node: SourceElement, row: Row) => {
      const cells = cellsOf(node);
      return drawSource(h, node, {
        attrs: {
          "data-lf-standing": row.standing,
          "aria-description":
            [row.answer, SAYS[row.standing]].filter(Boolean).join(", ") || "No answer",
          ...(!exhibit && { ...keys.field, tabindex: row === stop ? "0" : "-1" }),
        },
        children: [
          // What a stacked row needs of each cell: its column's name, and where the
          // facts end and the answers begin.
          ...node.children.map((cell) =>
            typeof cell === "string"
              ? drawSource(h, cell)
              : drawSource(h, cell, {
                  attrs: {
                    "data-lf-column": columns[cells.indexOf(cell)],
                    "data-lf-end": cell === cells.at(-1) ? "" : undefined,
                  },
                }),
          ),
          ...answers.map((answer, index) =>
            Mark(h, row, answer, {
              live,
              shortcut: live && index < 9 ? String(index + 1) : "",
            }),
          ),
        ],
      });
    };

    // A row that takes no answer, as a group's heading, runs the table's width.
    const drawOther = (node: SourceElement) =>
      drawSource(h, node, {
        children: [
          ...node.children.map((cell) => drawSource(h, cell)),
          h.td
            .key("lf-table:none")
            .class("lf-table-answer")
            .attr("data-lf-gen", "1")
            .attr("colspan", String(answers.length)),
        ],
      });

    const drawSection = (keys: WidgetKeys, section: SourceNode) =>
      typeof section === "string" || !/^t(head|body|foot)$/u.test(section.tag)
        ? drawSource(h, section)
        : drawSource(h, section, {
            children: section.children.map((node) => {
              if (typeof node === "string" || node.tag !== "tr")
                return drawSource(h, node);
              const row = rows.get(node);
              return node === head
                ? drawHead(keys, node)
                : row
                  ? drawRow(keys, node, row)
                  : drawOther(node);
            }),
          });

    // A row of the table's own foot, so it ends where the marks do at any width.
    const foot = h.tfoot
      .key("lf-table-foot")
      .class("lf-table-foot")
      .attr("data-lf-gen", "1")
      .children(
        h.tr.children(
          h.td.attr("colspan", String(columns.length + answers.length)).children(
            h.div.class("lf-table-end").children(
              h.span
                .class("lf-table-counts")
                .attr("role", "status")
                .children(
                  counts(list).map(({ standing, says, count }) =>
                    h.span
                      .key(standing)
                      .attr("data-lf-standing", standing)
                      .children(`${count} ${says}`),
                  ),
                ),
              exhibit
                ? null
                : actionPress(
                    h,
                    "commit",
                    "lf-table-done",
                    undefined,
                    { key: "lf-table-done" },
                    (press) =>
                      press
                        .attr("aria-pressed", done ? "true" : "false")
                        .attr(
                          "aria-disabled",
                          available(state, "done") ? undefined : "true",
                        )
                        .on("click", TableMessage.PressedDone())
                        .children("Done"),
                  ),
            ),
          ),
        ),
      );

    return drawRoot(h, (root) =>
      root
        .ref(TableRoot)
        .onMount(Attend({ problems: [...problems] }))
        .children(
          withKeys(h, rowKeys(live ? answers : []), (keys) =>
            (children ?? []).map((child) =>
              typeof child === "string" || child !== table
                ? drawSource(h, child)
                : drawSource(h, child, {
                    children: [
                      ...child.children.map((section) => drawSection(keys, section)),
                      foot,
                    ],
                  }),
            ),
          ),
        ),
    );
  },
});

const rowsIn = (source: unknown, state: WidgetState): Row[] => {
  const { attrs, children } = source as SourceElement;
  return [...read({ attrs, children, state }).rows.values()];
};

export default defineWidget("lf-table", Table, {
  answerWords: (_value: unknown, source: unknown, state: WidgetState) =>
    summary(rowsIn(source, state)),
  answered: (state: WidgetState, source: unknown) =>
    holds(sentOf(state), rowsIn(source, state)),
});
