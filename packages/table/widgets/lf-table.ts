/* lf-table: one question asked of every row of a table the author wrote.
 *
 * The user comes to rule on the rows: they agree with most of what the agent proposes,
 * change the few that are wrong, say why on some, and send the lot once. A row stands in
 * one of four ways, which the user and the agent both read apart:
 *
 * - `untouched`: the agent's proposal, which the user hasn't pressed;
 * - `confirmed`: the user pressed the answer the agent proposes;
 * - `changed`: the user pressed another;
 * - `open`: the agent proposed none and the user has given none.
 *
 * So agreeing is a press of its own. A list of pre-ticked boxes can't tell a row the user
 * weighed from one they never read, and people pass wrong proposals more often when an
 * answer arrives filled in. Done sends the untouched rows as untouched, and no control
 * answers several rows at once.
 *
 * Each answer is a column after the author's own, so a row's evidence is read before its
 * proposal, a column of marks shows at a glance the row that breaks a pattern, and the
 * page's `td:nth-child()` rules keep their cells. Narrower than that needs, the
 * stylesheet stacks each row, and each mark says its answer beside it.
 *
 * Keys. The marks are one Tab stop. Up and Down go between rows, landing on the row's
 * answer; Left and Right between a row's answers; Space presses a mark, as on any
 * button; a digit gives the row that answer. Enter gives the mark the user is on and goes
 * to the next row, as Enter does in a spreadsheet, so agreeing with a row is one key,
 * and after the last row it lands on Done.
 *
 * State. `answer` holds each row's ruling by the row's id, so a revision that adds,
 * drops or reorders rows, or changes a proposal, leaves the user's rulings alone, and
 * `restated` on a `<tr>` asks about that row again. `done` carries the whole table as the
 * user sent it, and holds until a row's answer differs from what it says. */
import {
  Command,
  Component,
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
  /** The row the columns are named in. */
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

function read(
  attrs: Readonly<Record<string, string>> | undefined,
  children: readonly SourceNode[] | undefined,
  state: WidgetState | undefined,
): Reading {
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

/** The table as Done sends it: which rows the user answered, which of those go against
 *  the agent, and which stand as it proposed without their word. */
const toSend = (rows: readonly Row[]): Sent => ({
  answered: byAnswer(rows.filter(({ ruling }) => ruling)),
  changed: rows.filter(({ standing }) => standing === "changed").map(({ id }) => id),
  as_proposed: byAnswer(rows.filter(({ standing }) => standing === "untouched")),
  unanswered: rows.filter(({ standing }) => standing === "open").map(({ id }) => id),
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
    count: rows.filter((row) => row.standing === standing).length,
  })).filter(({ count }) => count > 0);
const summary = (rows: readonly Row[]) =>
  counts(rows)
    .map(({ count, says }) => `${count} ${says}`)
    .join(", ");

// ---------- Moving between the marks ----------

const TableRoot = Renderer.ref<HTMLElement>("Table.root");
const MARK = ".lf-table-mark";
const rowOf = (mark: Element | null) => mark?.closest("tr") ?? null;
const marksIn = (row: Element | null) => [
  ...(row?.querySelectorAll<HTMLElement>(MARK) ?? []),
];
// Where the user lands on a row: the answer it has, else its first.
const standingMark = (row: Element | null) => {
  const marks = marksIn(row);
  return marks.find((mark) => mark.hasAttribute("data-lf-here")) ?? marks[0] ?? null;
};
const focusedIn = (root: Element) => {
  const at = document.activeElement;
  return at instanceof HTMLElement && root.contains(at) && at.matches(MARK) ? at : null;
};

const Walk = Command.make(
  "WalkTable",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(TableRoot));
      const at = root && focusedIn(root);
      if (!root || !at) return;
      if (binding === "ArrowLeft" || binding === "ArrowRight") {
        const marks = marksIn(rowOf(at));
        const next = marks[marks.indexOf(at) + (binding === "ArrowLeft" ? -1 : 1)];
        if (next) focusDestination(next, "move");
        return;
      }
      const rows = () =>
        [...root.querySelectorAll("tr")].flatMap((row) => standingMark(row) ?? []);
      const from = standingMark(rowOf(at));
      if (binding === "Enter" && rows().at(-1) === from) {
        const done = root.querySelector<HTMLElement>(".lf-table-done");
        if (done) {
          focusDestination(done, "move");
          scrollIntoView(done, { block: "nearest" });
        }
        return;
      }
      rowWalk({ id: "table", noun: "Row", rows, from: () => from })(
        binding === "Enter" ? "ArrowDown" : binding,
      );
    }),
);

const Reach = Command.make(
  "ReachTableMark",
  { args: { row: Schema.String, answer: Schema.String } },
  ({ row, answer }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(TableRoot));
      const mark = marksIn(root?.querySelector(`#${CSS.escape(row)}`) ?? null).find(
        (each) => each.getAttribute("data-lf-answer") === answer,
      );
      if (mark) focusDestination(mark, "move");
    }),
);

/** Tells the author what in the markup takes no answer, as the page's `error`s. */
const Report = Mount.make(
  "ReportTableProblems",
  { args: { problems: Schema.Array(Schema.String) } },
  (root: HTMLElement, _initial, changes) =>
    Effect.gen(function* () {
      const said = new Set<string>();
      yield* Stream.runForEach(changes, ({ problems }) =>
        Effect.sync(() => {
          for (const problem of problems) {
            if (said.has(problem)) continue;
            said.add(problem);
            reportFailure(root, new Error(problem));
          }
        }),
      );
      return Component.noop;
    }),
);

// ---------- The component ----------

const TableMessage = UiSchema.TaggedEnum({
  Reached: { row: Schema.String, answer: Schema.String },
  Pressed: { row: Schema.String, answer: Schema.String },
  Numbered: { answer: Schema.String },
  Took: {},
  Walked: { binding: Schema.String },
  PressedDone: {},
});
type TableMessage = typeof TableMessage.Type;

const TableProps = Schema.Struct(widgetProps);
type TableProps = typeof TableProps.Type;
const TableModel = Schema.Struct({
  // The mark the user last stood on, the table's one Tab stop.
  at: Schema.NullOr(Schema.Struct({ row: Schema.String, answer: Schema.String })),
});

const readProps = ({ attrs, children, state }: TableProps) =>
  read(attrs, children, state);
const available = (state: WidgetState | undefined, verb: "answer" | "done") => {
  const held = state?.[verb];
  return Boolean(held?.available || (held && "undoable" in held && held.undoable));
};

// Gives `row` the answer pressed, or takes the user's own answer off it where they press
// that again, which leaves the row as the agent proposed it.
const rule = (props: TableProps, id: string, answer: string) => {
  const row = [...readProps(props).rows.values()].find((each) => each.id === id);
  if (!row || !available(props.state, "answer")) return null;
  const next = row.ruling === answer ? "" : answer;
  return RecordAction.make({
    verb: "answer",
    detail: { row: id, answer: next },
    says: next ? `${next}: ${row.name}` : `Left ${row.name} as proposed`,
  }).pipe(Command.asNoop);
};

const SECTION = "In the table";
const markKeys = (
  answers: readonly string[],
  live: boolean,
): DrawnKeys<TableMessage> => ({
  title: SECTION,
  rows: [
    {
      id: "table.take",
      keys: ["Enter"],
      title: "Give this answer, then the next row",
      when: live,
      travels: true,
      message: TableMessage.Took(),
    },
    ...answers.map((answer, index) => ({
      id: `table.answer-${index + 1}`,
      keys: index < 9 ? [String(index + 1)] : [],
      title: answer,
      when: live,
      message: TableMessage.Numbered({ answer }),
    })),
    ...(
      [
        ["table.previous", "ArrowUp", "Previous row"],
        ["table.next", "ArrowDown", "Next row"],
        ["table.left", "ArrowLeft", "Answer before"],
        ["table.right", "ArrowRight", "Answer after"],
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
  keys: WidgetKeys,
  row: Row,
  answer: string,
  { live, stop }: { live: boolean; stop: boolean },
) => {
  const here = row.answer === answer;
  const proposed = row.proposal === answer;
  const says = here
    ? SAYS[row.standing]
    : proposed && row.standing === "changed"
      ? "was proposed"
      : "";
  const target = { row: row.id, answer };
  return h.td
    .key(`lf-answer:${answer}`)
    .class("lf-table-answer")
    .attr("data-lf-gen", "1")
    .attr("data-lf-standing", here ? row.standing : undefined)
    .children(
      keys
        .scope(h.button)
        .attrs(offerAttributes("button", "lf-table-mark"))
        .attr("role", "radio")
        .attr("aria-checked", here ? "true" : "false")
        .attr("aria-label", `${answer}: ${row.name}${says && `, ${says}`}`)
        .attr("aria-disabled", live ? undefined : "true")
        .attr("tabindex", stop ? "0" : "-1")
        .attr("data-lf-answer", answer)
        .attr("data-lf-here", here ? "" : undefined)
        .attr("data-lf-proposed", proposed ? "" : undefined)
        .on("focus", TableMessage.Reached(target))
        .on("click", TableMessage.Pressed(target))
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
    Reached: ($, at) => $.evolve({ at: { row: at.row, answer: at.answer } }),
    Pressed: ($, { row, answer }) => {
      const act = rule($.props, row, answer);
      return act ? $.run(act) : $.model;
    },
    Numbered: ($, { answer }) => {
      const at = $.model.at;
      const act = at && rule($.props, at.row, answer);
      return act ? $.run(act, Reach.make({ row: at.row, answer })) : $.model;
    },
    Took: ($) => {
      const at = $.model.at;
      if (!at) return $.model;
      const next = Walk.make({ binding: "Enter" }).pipe(Command.asNoop);
      const given = rulingOf($.props.state, at.row) === at.answer;
      const act = given ? null : rule($.props, at.row, at.answer);
      return act ? $.run(act, next) : $.run(next);
    },
    Walked: ($, { binding }) => $.run(Walk.make({ binding }).pipe(Command.asNoop)),
    PressedDone: ($) => {
      const { state } = $.props;
      if (!available(state, "done")) return $.model;
      const rows = [...readProps($.props).rows.values()];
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
    const { props } = h;
    const { answers, table, head, columns, rows, problems } = readProps(props);
    const list = [...rows.values()];
    const live = !props.exhibit && available(props.state, "answer");
    const done = holds(sentOf(props.state), list);
    // The mark the user left, else the first row's.
    const stop = list.find(({ id }) => id === at?.row) ?? list[0];
    const stopAt =
      stop && at && stop.id === at.row && answers.includes(at.answer)
        ? at.answer
        : stop?.answer || answers[0];

    const drawRow = (keys: WidgetKeys, node: SourceNode) => {
      if (typeof node === "string" || node.tag !== "tr") return drawSource(h, node);
      const row = rows.get(node);
      if (node === head)
        return drawSource(h, node, {
          children: [
            ...node.children.map((cell) => drawSource(h, cell)),
            ...answers.map((answer, index) =>
              h.th
                .key(`lf-answer:${answer}`)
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
      if (!row)
        return drawSource(h, node, {
          children: [
            ...node.children.map((cell) => drawSource(h, cell)),
            h.td
              .key("lf-answer")
              .class("lf-table-answer")
              .attr("data-lf-gen", "1")
              .attr("colspan", String(answers.length)),
          ],
        });
      let column = -1;
      return drawSource(h, node, {
        attrs: { "data-lf-standing": row.standing },
        children: [
          ...node.children.map((cell) => {
            if (typeof cell === "string") return drawSource(h, cell);
            column += 1;
            return drawSource(h, cell, {
              attrs: { "data-lf-column": columns[column] || undefined },
            });
          }),
          ...answers.map((answer) =>
            Mark(h, keys, row, answer, {
              live,
              stop: row === stop && answer === stopAt,
            }),
          ),
        ],
      });
    };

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
              props.exhibit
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
                          available(props.state, "done") ? undefined : "true",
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
        .onMount(Report({ problems: [...problems] }))
        .children(
          withKeys(h, markKeys(answers, live), (keys) =>
            (props.children ?? []).map((child) =>
              child !== table || typeof child === "string"
                ? drawSource(h, child)
                : drawSource(h, child, {
                    children: [
                      ...child.children.map((section) =>
                        typeof section === "string" ||
                        !["thead", "tbody", "tfoot"].includes(section.tag)
                          ? drawSource(h, section)
                          : drawSource(h, section, {
                              children: section.children.map((node) =>
                                drawRow(keys, node),
                              ),
                            }),
                      ),
                      foot,
                    ],
                  }),
            ),
          ),
        ),
    );
  },
});

const isSource = (value: unknown): value is SourceElement =>
  typeof value === "object" &&
  value !== null &&
  "attrs" in value &&
  "children" in value;

const rowsIn = (source: unknown, state: WidgetState) =>
  isSource(source) ? [...read(source.attrs, source.children, state).rows.values()] : [];

export default defineWidget("lf-table", Table, {
  answerWords: (_value: unknown, source: unknown, state: WidgetState) =>
    summary(rowsIn(source, state)),
  answered: (state: WidgetState, source: unknown) =>
    holds(sentOf(state), rowsIn(source, state)),
});
