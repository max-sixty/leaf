/* lf-table: one question asked of every row of a table the author wrote.
 *
 * The user agrees with most of what the agent proposes, changes the few rows that are
 * wrong, says why on some, and sends what they have. So agreeing is a press of its own, and
 * Done sends only the rows the user answered: a Done that swept in the unread rows would
 * leave a user partway down the list with nothing true to press. Done closes the question
 * whatever rows they leave, since a page may ask only about the rows they care about, and
 * the line under the table still counts those. Answering another opens it until the next
 * Done. No control answers several rows at once.
 *
 * A row counts whether or not it shows. An answer given before a filter or a fold hid its
 * row is still the user's, so Done sends it. The line under the table counts the hidden
 * rows nobody answered apart from those left to answer where the user is. The arrows,
 * Enter and that line's links pass the hidden rows by.
 *
 * Each answer is a column after the author's own, so a row's evidence is read before its
 * proposal and the page's `td:nth-child()` rules keep their cells. Where the columns don't
 * fit, the stylesheet stacks each row and each mark says its answer beside it.
 *
 * Keys. The rows share one Tab stop, and the row the user is on is the place Leaf's own
 * keys act on, so `c` comments on it. Enter agrees with a row and goes to the next, as
 * Enter does in a spreadsheet, and after the last it lands on Done. It stays on a row the
 * agent proposes nothing for until the user answers it, so nobody holding to Enter passes
 * the rows that need them most. A mark takes no focus, so a press on one leaves the user
 * on its row, for the same keys. Pressing the answer a row has clears it, by its mark or
 * its number, as it does an option.
 *
 * State. `answer` holds each row's ruling by the row's id, so a revision that adds, drops
 * or reorders rows, or changes a proposal, leaves the user's rulings alone. `done` carries
 * the answers as the user sent them, and holds until one differs from what it says. */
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
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { labelWords } from "/runtime/lib/words.js";

// ---------- The table as its markup and the user's rulings leave it ----------

type Row = Readonly<{ id: string; name: string; proposal: string; ruling: string }>;

const TableProps = Schema.Struct(widgetProps);
type TableProps = typeof TableProps.Type;

const elements = (
  node: { readonly children?: readonly SourceNode[] | undefined } | undefined,
  ...tags: readonly string[]
) =>
  (node?.children ?? []).filter(
    (child): child is SourceElement =>
      typeof child !== "string" && tags.includes(child.tag),
  );
const cellsOf = (row: SourceElement) => elements(row, "td", "th");
/** What `node` says, short of what a disclosure in it holds. */
const words = (node: SourceElement) =>
  labelWords(
    sourceText({
      ...node,
      children: node.children.filter(
        (child) => typeof child === "string" || child.tag !== "details",
      ),
    }),
  );

function read(widget: Pick<TableProps, "attrs" | "children" | "state">) {
  const problems: string[] = [];
  const answers = (widget.attrs?.answers ?? "").split(",").map((each) => each.trim());
  // An answer that a revision no longer offers is no answer to it.
  const offered = (answer: unknown) => answers.find((each) => each === answer) ?? "";
  const given = widget.state?.answer;
  const units = given && "units" in given ? given.units : {};
  const [table] = elements(widget, "table");
  if (!table) problems.push("lf-table wraps one <table>, as its own child");
  else if (!elements(table, "thead").length)
    problems.push("The <table> has no <thead>, where the answers are named");
  const rows = new Map<SourceElement, Row>();
  for (const node of elements(table, "tbody").flatMap((body) => elements(body, "tr"))) {
    const cells = cellsOf(node);
    if (!cells[0]) continue;
    // A row whose one cell heads a group asks nothing.
    if (cells.length === 1 && cells[0].attrs.scope === "rowgroup") continue;
    const { id, "data-answer": proposed } = node.attrs;
    const name = words(cells.find(({ attrs }) => attrs.scope === "row") ?? cells[0]);
    if (!id) {
      problems.push(`The row “${name}” has no id, so it takes no answer`);
      continue;
    }
    const proposal = offered(proposed);
    if (proposed && !proposal)
      problems.push(`#${id}'s data-answer, “${proposed}”, is none of \`answers\``);
    rows.set(node, { id, name, proposal, ruling: offered(units[id]?.detail?.answer) });
  }
  const list = [...rows.values()];
  const done = widget.state?.done;
  const sent = done && "action" in done && done.action ? done.detail.answered : null;
  return {
    answers,
    table,
    rows,
    list,
    answered: list.filter(({ ruling }) => ruling),
    left: list.filter(({ ruling }) => !ruling),
    changed: list.filter(
      ({ proposal, ruling }) => proposal && ruling && ruling !== proposal,
    ),
    /** The user's answers counted in the author's words: "26 Delete, 6 Keep". */
    tally: answers
      .map((answer) => [list.filter(({ ruling }) => ruling === answer).length, answer])
      .filter(([count]) => count)
      .map((counted) => counted.join(" "))
      .join(", "),
    /** Whether what the user sent still says each answer they have given. */
    done:
      sent !== null &&
      list.every(
        ({ id, ruling }) =>
          ((sent as Readonly<Record<string, string>>)[id] ?? "") === ruling,
      ),
    problems,
  };
}

// ---------- Acting on the rows the view drew ----------

const TableRoot = Renderer.ref<HTMLElement>("Table.root");
const ROW = "tr[data-lf-row]";

/** Goes from the row the user is on where `binding` leads, and past the last to Done. */
const Walk = Command.make(
  "WalkTable",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(TableRoot));
      if (!root) return;
      const rows = () =>
        [...root.querySelectorAll<HTMLElement>(ROW)].filter((row) =>
          row.checkVisibility(),
        );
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

const TableMessage = UiSchema.TaggedEnum({
  Reached: { row: Schema.String },
  /** The rows that a filter or a fold of the page's keeps from showing. */
  Hid: { rows: Schema.Array(Schema.String) },
  /** `row` is null for a key, which answers the row the user is on. */
  Answered: { row: Schema.NullOr(Schema.String), answer: Schema.String },
  Agreed: {},
  Walked: { binding: Schema.String },
  PressedDone: {},
});
type TableMessage = typeof TableMessage.Type;

/** Hears which row the user is on and which rows show, which the view can't, since Leaf
 *  draws the author's rows, and tells the author what in the markup takes no answer. A
 *  filter can swap one row for another and leave the table its size, so each row's own
 *  size is watched too. The count under the table can resize it, so it's sent in the next
 *  frame, once the sizes that changed it are delivered. */
const Attend = Mount.makeStream(
  "AttendTable",
  { args: { problems: Schema.Array(Schema.String) } },
  (root: HTMLElement, _initial, changes) =>
    Stream.merge(
      listenEvents<TableMessage>((say, signal) => {
        root.addEventListener(
          "focusin",
          ({ target }) => {
            const row = target instanceof Element ? target.closest(ROW) : null;
            if (row && root.contains(row)) say(TableMessage.Reached({ row: row.id }));
          },
          { signal },
        );
        let hid = "";
        const watched = new WeakSet<Element>();
        const look = () => {
          const rows = [...root.querySelectorAll<HTMLElement>(ROW)];
          for (const row of rows)
            if (!watched.has(row)) {
              watched.add(row);
              sizes.observe(row);
            }
          const gone = rows.filter((row) => !row.checkVisibility()).map(({ id }) => id);
          if (hid === (hid = gone.join(" "))) return;
          say(TableMessage.Hid({ rows: gone }));
        };
        const sizes = sizeObserver(() => nextRender(look));
        sizes.observe(root);
        return () => sizes.disconnect();
      }),
      changes.pipe(
        Stream.tap(({ problems }) =>
          Effect.sync(() => {
            for (const problem of problems) reportFailure(root, new Error(problem));
          }),
        ),
        Stream.drain,
      ),
    ),
);

// ---------- The component ----------

const live = ({ exhibit, state }: TableProps) =>
  !exhibit && Boolean(state?.answer?.available);

// Gives the row `answer`, or clears the one it has.
const rule = (props: TableProps, row: Row, answer: string | null) =>
  live(props)
    ? [
        RecordAction.make({
          verb: "answer",
          detail: { row: row.id, answer },
          says: `${answer ?? "Cleared"}: ${row.name}`,
        }).pipe(Command.asNoop),
      ]
    : [];

// The button that sends the answers, which Questions offers too.
const DONE = "table.done";
const tableKeys = (
  answers: readonly string[],
  done: { readonly chosen: boolean; readonly when: boolean },
): DrawnKeys<TableMessage> => ({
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
      keys: [String(index + 1)],
      title: answer,
      message: TableMessage.Answered({ row: null, answer }),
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
    {
      id: DONE,
      contextKeys: [],
      decision: true,
      commits: true,
      title: "Done",
      message: TableMessage.PressedDone(),
      ...done,
    },
  ],
});

const Table = Html.component({
  name: "Table",
  props: TableProps,
  // The row the user last stood on, the rows' one Tab stop.
  model: Schema.Struct({
    at: Schema.NullOr(Schema.String),
    hidden: Schema.Array(Schema.String),
  }),
  message: TableMessage,
}).make({
  init: () => ({ at: null, hidden: [] }),
  update: {
    Reached: ($, { row }) => $.evolve({ at: row }),
    Hid: ($, { rows }) => $.evolve({ hidden: rows }),
    Answered: ($, { row: id, answer }) => {
      const row = read($.props).list.find((each) => each.id === (id ?? $.model.at));
      if (!row) return $.model;
      return $.run(...rule($.props, row, answer === row.ruling ? null : answer));
    },
    Agreed: ($) => {
      const { at } = $.model;
      const row = read($.props).list.find(({ id }) => id === at);
      if (!row?.ruling && !row?.proposal) return $.model;
      return $.run(
        ...(row.ruling ? [] : rule($.props, row, row.proposal)),
        Walk.make({ binding: "Enter" }).pipe(Command.asNoop),
      );
    },
    Walked: ($, { binding }) => $.run(Walk.make({ binding }).pipe(Command.asNoop)),
    PressedDone: ($) => {
      const { answered, changed, left, tally, done } = read($.props);
      if (!live($.props) || !answered.length) return $.model;
      return $.run(
        done
          ? TakeBack.make({ verb: "done" }).pipe(Command.asNoop)
          : RecordAction.make({
              verb: "done",
              detail: {
                answered: Object.fromEntries(
                  answered.map(({ id, ruling }) => [id, ruling]),
                ),
                changed: changed.map(({ id }) => id),
                left: Object.fromEntries(
                  left.map(({ id, proposal }) => [id, proposal || null]),
                ),
              },
              says: `Done: ${tally}`,
            }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, { at, hidden }) => {
    const { exhibit, children } = h.props;
    const {
      answers,
      table,
      rows,
      list,
      answered,
      left,
      changed,
      done,
      tally,
      problems,
    } = read(h.props);
    // The row the columns are named in.
    const head = elements(table, "thead")
      .flatMap((section) => elements(section, "tr"))
      .at(-1);
    const columns = head ? cellsOf(head).map(words) : [];
    const facts = Math.max(0, ...[...rows.keys()].map((row) => cellsOf(row).length));
    const takes = live(h.props);
    const shows = ({ id }: Row) => !hidden.includes(id);
    const stop =
      [...list.filter(({ id }) => id === at), ...left, ...list].find(shows) ?? list[0];

    // One answer on one row: a mark whose press covers its whole cell.
    const mark = (row: Row, answer: string) => {
      const proposed = row.proposal === answer;
      return h.td
        .key(`lf-table:${answer}`)
        .class("lf-table-answer")
        .attr("data-lf-gen", "1")
        .attr("data-lf-answer", answer)
        .children(
          h.span
            .attrs(offerAttributes("span", "lf-table-mark"))
            .attr("role", "radio")
            .attr("aria-checked", row.ruling === answer ? "true" : "false")
            .attr("aria-label", `${answer}: ${row.name}${proposed ? ", proposed" : ""}`)
            .attr("aria-disabled", takes ? undefined : "true")
            .attr("data-lf-proposed", proposed ? "" : undefined)
            .on("click", TableMessage.Answered({ row: row.id, answer }))
            .children(
              row.ruling === answer ? iconSvg(h, "check", "lf-table-check") : null,
              h.span.class("lf-table-word").children(answer),
            ),
        );
    };

    const nameOf = (keys: WidgetKeys, answer: string, index: number) =>
      h.th
        .key(`lf-table:${answer}`)
        .class("lf-table-answer")
        .attr("scope", "col")
        .attr("data-lf-gen", "1")
        .children(
          // Whose mark a dashed ring is, and the key that agrees with it, said once where
          // the header stays in view.
          index === 0 && list.some(({ proposal }) => proposal)
            ? h.span
                .class("lf-table-key")
                .attr("aria-hidden", "true")
                .children("proposed", keys.badge(h.kbd, "table.agree"))
            : null,
          answer,
          keys.badge(h.kbd, `table.answer-${index + 1}`),
        );

    // One of the author's rows, then what the answers' columns hold on it: a mark each,
    // their names, or nothing, as on a row that names a group.
    const drawRow = (keys: WidgetKeys, node: SourceElement) => {
      const row = rows.get(node);
      const cells = cellsOf(node);
      // The keys go from row to row, so each says its facts and where its answer stands.
      const says = cells.map((cell, index) => {
        const fact = words(cell);
        return fact && fact !== row?.name ? [columns[index], fact].join(": ") : "";
      });
      return drawSource(h, node, {
        attrs: row
          ? {
              "data-lf-row": !row.ruling
                ? "left"
                : changed.includes(row)
                  ? "changed"
                  : "answered",
              ...(!exhibit && {
                ...keys.field,
                tabindex: row === stop ? "0" : "-1",
                "aria-label": [row.name, ...says].filter(Boolean).join(", "),
                "aria-description": row.ruling
                  ? `answered ${row.ruling}`
                  : row.proposal && `proposed ${row.proposal}`,
              }),
            }
          : {},
        children: [
          // A stacked row names each fact's column beside it.
          ...node.children.map((cell) =>
            typeof cell === "string" || !row
              ? drawSource(h, cell)
              : drawSource(h, cell, {
                  attrs: {
                    "data-lf-column": columns[cells.indexOf(cell)],
                  },
                }),
          ),
          ...(row
            ? answers.map((answer) => mark(row, answer))
            : node === head
              ? answers.map((answer, index) => nameOf(keys, answer, index))
              : [
                  h.td
                    .key("lf-table:none")
                    .class("lf-table-answer")
                    .attr("data-lf-gen", "1")
                    .attr("colspan", String(answers.length)),
                ]),
        ],
      });
    };

    // How many rows stand one way, with a way to the first of them that shows.
    const counted = (rows: readonly Row[], says: string) => {
      if (!rows.length) return null;
      const said = `${rows.length} ${says}`;
      const first = rows.find(shows);
      return h.span
        .key(says)
        .children(first ? h.a.attr("href", `#${first.id}`).children(said) : said);
    };
    const sends = takes && answered.length > 0;
    // Done opens it, clear of Leaf's own button at the window's bottom right.
    const foot = (keys: WidgetKeys) =>
      h.tfoot
        .key("lf-table-foot")
        .class("lf-table-foot")
        .attr("data-lf-gen", "1")
        .children(
          h.tr.children(
            h.td.attr("colspan", String(facts + answers.length)).children(
              h.div.class("lf-table-end").children(
                actionPress(
                  h,
                  "commit",
                  "lf-table-done",
                  undefined,
                  { key: "lf-table-done" },
                  (press) =>
                    keys
                      .control(press, DONE)
                      .attr("aria-pressed", done ? "true" : "false")
                      .attr("aria-disabled", sends ? undefined : "true")
                      .on("click", TableMessage.PressedDone())
                      .children("Done"),
                ),
                // What Done sends and leaves, or once pressed what it sent.
                h.div
                  .class("lf-table-sum")
                  .attr("role", "status")
                  .children(
                    answered.length > 0 &&
                      h.span
                        .key("answered")
                        .children(
                          `${done ? "Done" : `${answered.length} answered`}: ${tally}`,
                        ),
                    counted(changed, "changed"),
                    counted(left.filter(shows), "left"),
                    counted(
                      left.filter((row) => !shows(row)),
                      "hidden",
                    ),
                  ),
              ),
            ),
          ),
        );

    return drawRoot(h, (root) =>
      root
        .ref(TableRoot)
        .onMount(Attend({ problems }))
        // What the stylesheet reckons the columns' room from.
        .style({
          "--lf-table-facts": String(facts),
          "--lf-table-answers": String(answers.length),
        })
        .children(
          withKeys(
            h,
            tableKeys(takes ? answers : [], { chosen: done, when: sends }),
            (keys) => {
              const draw = (
                node: SourceNode,
              ): ReturnType<typeof drawSource<TableMessage>> =>
                typeof node === "string"
                  ? drawSource(h, node)
                  : node.tag === "tr"
                    ? drawRow(keys, node)
                    : node === table || /^t(head|body|foot)$/u.test(node.tag)
                      ? drawSource(h, node, {
                          children: [
                            ...node.children.map(draw),
                            node === table && !exhibit ? foot(keys) : null,
                          ],
                        })
                      : drawSource(h, node);
              return (children ?? []).map(draw);
            },
          ),
        ),
    );
  },
});

const readSource = (source: unknown, state: WidgetState) =>
  read({ ...(source as SourceElement), state });

export default defineWidget("lf-table", Table, {
  answerWords: (_value: unknown, source: unknown, state: WidgetState) =>
    readSource(source, state).tally,
  answered: (state: WidgetState, source: unknown) => readSource(source, state).done,
});
