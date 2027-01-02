/* lf-table: one question asked of every row of a table the author wrote.
 *
 * The user agrees with most of what the agent recommends, changes the few rows that are
 * wrong, says why on some, and sends what they have. So agreeing is a press of its own, and
 * Done sends only the rows the user answered: a Done that swept in the unread rows would
 * leave a user partway down the list with nothing true to press. Done closes the question
 * whatever rows they leave, since a page may ask only about the rows they care about, and
 * the bar still counts those. A row the user answers or clears after Done
 * takes the answers back first, so the question is open until Done sends them as they now
 * stand, at each undo too. No control answers several rows at once.
 *
 * A row counts whether or not it shows. An answer given before a filter or a fold hid its
 * row is still the user's, so Done sends it. The bar counts the hidden rows nobody answered
 * apart from those left to answer where the user is. The arrows, Enter and Next pass the
 * hidden rows by.
 *
 * The bar is the table's foot: Done, how many rows are left, a mark for each row, and the
 * way to the next one left. It sticks above the window's foot until the user reaches the
 * table's own, so someone partway down, or back after a break, sees how much is left. The
 * maintainer chose what it holds, which leaves out how many rows the user changed.
 *
 * Each answer is a column after the author's own, so a row's evidence is read before its
 * recommendation and the page's `td:nth-child()` rules keep their cells. Where the columns don't
 * fit, the stylesheet stacks each row and each mark says its answer beside it.
 *
 * Keys. The rows share one Tab stop, and the row the user is on is the place Leaf's own
 * keys act on, so `c` comments on it. Enter agrees with a row and goes to the next, as
 * Enter does in a spreadsheet, and after the last to the first still left, or to Done, where
 * one more Enter sends, only at none. It stays on a row the
 * agent recommends nothing for until the user answers it, so nobody holding to Enter passes
 * the rows that need them most. A mark takes no focus, so a press on one leaves the user
 * on its row, which Enter, the numbers and the arrows go on from. `c` then comments on the
 * page, as after a press on any control, which the maintainer chose
 * (comment-destination.ts). Pressing the answer a row has clears it, by its mark or
 * its number, as it does an option.
 *
 * State. `mark` holds each row's ruling by the row's id, so a revision that adds, drops
 * or reorders rows, or changes a recommendation, leaves the user's rulings alone. It also
 * holds what was recommended as the user gave it, and an answered row goes on showing that,
 * since a later revision may recommend what they answered, and the row is still one they
 * changed. `done` carries
 * the answers as the user sent them, and holds until one differs from what it says.
 *
 * A row the user answered in words has no press, and the agent can't make one for them. It
 * writes `settled` on the row, or on the table for every row, which is then not left. The
 * word that says so is in the agent's blue, no mark fills, and Done reports only presses.
 * The user's own press on the row comes before it. */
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
  type WidgetComponent,
  type RenderedKeys,
  renderHost,
  renderSource,
  Leaf,
  type SourceElement,
  type SourceNode,
  sourceText,
  Focus,
  scrollIntoView,
  widgetContract,
  type WidgetKeys,
  withKeys,
  rowWalk,
} from "/runtime/leaf.js";
import type { LfTable } from "../registry.js";
import { buttonView, controlAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { answerDigits, rowWalkKeys } from "/runtime/lib/keys.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { labelWords } from "/runtime/lib/text-format.js";

// ---------- The table as its markup and the user's rulings leave it ----------

/** `recommended` is what was recommended as the user answered, or what the agent
 *  recommends until they do. `stands` is `answered` by the user's press, `settled` by the
 *  agent's markup, or `left`. */
type Row = Readonly<{
  id: string;
  name: string;
  recommended: string;
  ruling: string;
  stands: "answered" | "settled" | "left";
}>;

const { props, RecordAction } = widgetContract<LfTable>();
const TableProps = Schema.Struct(props);
type TableProps = typeof TableProps.Type;

const elements = (
  node: { readonly children?: readonly SourceNode[] | undefined } | undefined,
  ...tags: readonly string[]
) => elementChildren(node?.children).filter((child) => tags.includes(child.tag));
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
  const answers = (widget.attrs.answers ?? "").split(",").map((each) => each.trim());
  // An answer that a revision no longer offers is no answer to it.
  const offered = (answer: unknown) => answers.find((each) => each === answer) ?? "";
  const units = widget.state?.mark?.units ?? {};
  const settled = Object.hasOwn(widget.attrs, "settled");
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
    const { id, "data-recommended": advised } = node.attrs;
    const name = words(cells.find(({ attrs }) => attrs.scope === "row") ?? cells[0]);
    if (!id) {
      problems.push(`The row “${name}” has no id, so it takes no answer`);
      continue;
    }
    if (advised && !offered(advised))
      problems.push(`#${id}'s data-recommended, “${advised}”, is none of \`answers\``);
    const given = units[id]?.detail;
    const ruling = offered(given?.answer);
    const recommended = offered(ruling ? given?.recommended : advised);
    const ended = settled || Object.hasOwn(node.attrs, "settled");
    const stands = ruling ? "answered" : ended ? "settled" : "left";
    rows.set(node, { id, name, recommended, ruling, stands });
  }
  const list = [...rows.values()];
  const done = widget.state?.done;
  const sent = done?.detail.answered ?? null;
  return {
    answers,
    table,
    rows,
    list,
    answered: list.filter(({ ruling }) => ruling),
    left: list.filter(({ stands }) => stands === "left"),
    changed: list.filter(
      ({ recommended, ruling }) => recommended && ruling && ruling !== recommended,
    ),
    /** The user's answers counted in the author's words: "26 Delete, 6 Keep". */
    tally: answers
      .map((answer) => [list.filter(({ ruling }) => ruling === answer).length, answer])
      .filter(([count]) => count)
      .map((counted) => counted.join(" "))
      .join(", "),
    /** Whether Done has sent an answer that the user hasn't taken back. */
    sent: sent !== null,
    /** Whether that answer says each answer the rows show. */
    done: sent !== null && list.every(({ id, ruling }) => (sent[id] ?? "") === ruling),
    /** Whether the agent has that answer. */
    delivered: Boolean(done?.delivered),
    /** Whether the agent ended the table's question, which then asks for no press. */
    settled,
    problems,
  };
}

/** The track's fill: a band for each run of rows left or not, as wide as its share of
 *  them. A run left is at least 2px, so one row among hundreds still shows on a phone. */
const marksOf = (list: readonly Row[]) => {
  const bands: string[] = [];
  let from = 0;
  list.forEach(({ stands }, index) => {
    const isLeft = stands === "left";
    const next = list[index + 1];
    if (next && (next.stands === "left") === isLeft) return;
    const at = (row: number) => `${((row / list.length) * 100).toFixed(3)}%`;
    const end = at(index + 1);
    bands.push(
      isLeft
        ? `var(--lf-table-left) ${at(from)} max(${end}, ${at(from)} + 2px)`
        : `var(--lf-table-answered) 0 ${end}`,
    );
    from = index + 1;
  });
  return bands.join(", ");
};

// ---------- Acting on the rows the view drew ----------

const TableRoot = Renderer.ref<HTMLElement>("Table.root");
const ROW = "tr[data-lf-table-row]";

/** Goes from the row the user is on where `binding` leads, and past the last round to the
 *  first row left, or to Done at none. */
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
      const shown = binding === "Enter" ? rows() : [];
      if (done && from && shown.at(-1) === from) {
        const end =
          shown.find((row) => row !== from && row.dataset["lfTableRow"] === "left") ??
          done;
        Focus.to(end, "move");
        scrollIntoView(end, { block: "nearest" });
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
  /** Another widget asks for a row's answer, as form data: `gym=Cancel`. */
  Asked: { query: Schema.String, label: Schema.String },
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
        // A press on the track goes to the row whose mark it is on, as the arrows do.
        root.addEventListener(
          "click",
          ({ target, clientX }) => {
            const track =
              target instanceof Element && target.closest(".lf-table-track");
            if (!track) return;
            const { left, width } = track.getBoundingClientRect();
            const share = (clientX - left) / width;
            const rows = [...root.querySelectorAll<HTMLElement>(ROW)];
            const along = track.matches(":dir(rtl)") ? 1 - share : share;
            const row =
              rows[Math.min(rows.length - 1, Math.floor(along * rows.length))];
            if (!row?.checkVisibility()) return;
            Focus.to(row, "move");
            scrollIntoView(row, { block: "center" });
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

const live = ({ readonly, state }: TableProps) =>
  !readonly && Boolean(state?.mark?.available);

const takeBack = () =>
  RecordAction.make({
    verb: "done",
    detail: { value: null },
    summary: "Took back the answers",
  });

// Gives the row `answer`, or clears the one it has, once the answers Done sent are taken back.
const rule = (props: TableProps, row: Row, answer: string | null, says = "") =>
  live(props)
    ? [
        ...(read(props).sent ? [takeBack()] : []),
        RecordAction.make({
          verb: "mark",
          detail: {
            row: row.id,
            answer,
            ...(answer && row.recommended && { recommended: row.recommended }),
          },
          summary: says || `${answer ?? "Cleared"}: ${row.name}`,
        }),
      ]
    : [];

const rowKeys = (answers: readonly string[]): RenderedKeys<TableMessage> => {
  const digits = answerDigits(answers.map((title) => ({ title })));
  return {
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
        keys: digits[index] ? [digits[index]] : [],
        title: answer,
        message: TableMessage.Answered({ row: null, answer }),
      })),
      ...rowWalkKeys("table", "row", (binding) => TableMessage.Walked({ binding })),
    ],
  };
};

export const Table = Html.component({
  name: "Table",
  props: TableProps,
  // The row the user last stood on, the rows' one Tab stop.
  model: Schema.Struct({
    at: Schema.NullOr(Schema.String),
    hidden: Schema.Array(Schema.String),
  }),
  message: TableMessage,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? TableMessage.Asked({ query: ask.value, label: ask.label })
          : undefined,
      report: (_model, props) => ({
        outputs: {
          values: Object.fromEntries(
            read(props).list.map(({ id, ruling }) => [id, ruling || null]),
          ),
        },
      }),
    },
  },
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
    Asked: ($, { query, label }) => {
      const { list, answers } = read($.props);
      const [[id, answer] = []] = new URLSearchParams(query);
      const row = list.find((each) => each.id === id);
      if (!row || answer === row.ruling) return $.model;
      if (answer && !answers.includes(answer)) return $.model;
      return $.run(...rule($.props, row, answer || null, label));
    },
    Agreed: ($) => {
      const { at } = $.model;
      const row = read($.props).list.find(({ id }) => id === at);
      if (!row) return $.model;
      const asks = row.stands === "left";
      if (asks && !row.recommended) return $.model;
      return $.run(
        ...(asks ? rule($.props, row, row.recommended) : []),
        Walk.make({ binding: "Enter" }).pipe(Command.asNoop),
      );
    },
    Walked: ($, { binding }) => $.run(Walk.make({ binding }).pipe(Command.asNoop)),
    PressedDone: ($) => {
      const { answered, changed, left, tally, done } = read($.props);
      if (!live($.props) || !answered.length || done) return $.model;
      return $.run(
        RecordAction.make({
          verb: "done",
          detail: {
            answered: Object.fromEntries(
              answered.map(({ id, ruling }) => [id, ruling]),
            ),
            changed: changed.map(({ id }) => id),
            left: Object.fromEntries(
              left.map(({ id, recommended }) => [id, recommended || null]),
            ),
          },
          summary: tally,
        }),
      );
    },
  },
  view: (h, { at, hidden }) => {
    const { readonly, children } = h.props;
    const {
      answers,
      table,
      rows,
      list,
      answered,
      left,
      done,
      delivered,
      settled,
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
    const mark = (keys: WidgetKeys, row: Row, answer: string) => {
      const recommended = row.recommended === answer;
      const picked = row.ruling === answer;
      const cell = h.td
        .key(`lf-table:${answer}`)
        .class("lf-table-answer")
        .attr("data-lf-gen", "1")
        .attr("data-lf-answer", answer);
      if (readonly)
        return cell.children(
          h.span
            .class(`lf-table-read${recommended ? " lf-recommended" : ""}`)
            .children(
              picked
                ? symbolSvg(h, "check", "lf-picked")
                    .attr("role", "img")
                    .attr("aria-label", `${answer}: ${row.name}`)
                    .attr("aria-hidden", undefined)
                : null,
              h.span.class("lf-table-word").children(answer),
            ),
        );
      return cell.children(
        h.span
          .attrs(controlAttributes("span", "lf-table-mark"))
          .attr("role", "radio")
          .attr("aria-checked", picked ? "true" : "false")
          .attr(
            "aria-label",
            `${answer}: ${row.name}${recommended ? ", recommended" : ""}`,
          )
          .attr("title", picked && delivered ? "Delivered" : undefined)
          .attr("aria-disabled", takes ? undefined : "true")
          .on("click", TableMessage.Answered({ row: row.id, answer }))
          .children(
            picked
              ? symbolSvg(h, delivered ? "delivered" : "check", "lf-picked")
              : null,
            takes && row === stop && recommended && row.stands === "left"
              ? keys.badge(h.kbd, "table.agree")
              : null,
            h.span
              .class(`lf-table-word${recommended ? " lf-recommended" : ""}`)
              .children(answer),
          ),
      );
    };

    const nameOf = (keys: WidgetKeys, answer: string, index: number) =>
      h.th
        .key(`lf-table:${answer}`)
        .class("lf-table-answer")
        .attr("scope", "col")
        .attr("data-lf-gen", "1")
        .children(answer, keys.badge(h.kbd, `table.answer-${index + 1}`));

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
      return renderSource(h, node, {
        attrs: row
          ? {
              "data-lf-table-row": row.stands,
              ...(!readonly && {
                ...keys.field,
                tabindex: row === stop ? "0" : "-1",
                "aria-label": [row.name, ...says].filter(Boolean).join(", "),
                "aria-description": row.ruling
                  ? `answered ${row.ruling}${delivered ? ", delivered" : ""}`
                  : [
                      row.stands === "settled" && "settled",
                      row.recommended && `recommended ${row.recommended}`,
                    ]
                      .filter(Boolean)
                      .join(", "),
              }),
            }
          : {},
        children: [
          // A stacked row names each fact's column beside it.
          ...node.children.map((cell) =>
            typeof cell === "string" || !row
              ? renderSource(h, cell)
              : renderSource(h, cell, {
                  attrs: {
                    "data-lf-column": columns[cells.indexOf(cell)],
                  },
                }),
          ),
          ...(row
            ? answers.map((answer) => mark(keys, row, answer))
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

    // The bar: Done, the way to the next row left from where the user is, how many are
    // left, and where they lie. The words change with each answer, so they come after the
    // controls, which then stay where the user presses. What Leaf says by its button, at
    // the window's bottom right, stands over the bar's end for a moment, so the track ends
    // it and no press does.
    const open = left.filter(shows);
    const from = list.findIndex(({ id }) => id === at);
    const next =
      list.find((row, index) => index > from && row.stands === "left" && shows(row)) ??
      open[0];
    const hid = left.length - open.length;
    const count = open.length
      ? `${done ? "Sent, " : ""}${open.length} left`
      : done
        ? "Sent, none left"
        : "None left";
    const foot = h.tfoot
      .key("lf-table-foot")
      .class("lf-table-foot")
      .attr("data-lf-gen", "1")
      .attr("data-lf-sticks", takes && !settled ? "" : undefined)
      .children(
        h.tr.children(
          h.td.attr("colspan", String(facts + answers.length)).children(
            h.div.class("lf-table-bar").children(
              buttonView(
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
                      takes && answered.length > 0 ? undefined : "true",
                    )
                    .on("click", TableMessage.PressedDone())
                    .children("Done"),
              ),
              takes && next
                ? h.a
                    .class("lf-table-next")
                    .attr("href", `#${next.id}`)
                    .attr("aria-label", `Next row left: ${next.name}`)
                    .children("Next")
                : null,
              h.span
                .class("lf-table-count")
                .children(
                  count,
                  takes && !settled && !open.length && !done && answered.length > 0
                    ? h.span.class("lf-table-press").children(": press Done")
                    : null,
                  hid ? ` \u00b7 ${hid} hidden` : null,
                ),
              list.some(({ recommended }) => recommended)
                ? h.span
                    .class("lf-table-key")
                    .attr("aria-hidden", "true")
                    .children("recommended")
                : null,
              h.span
                .class("lf-table-track")
                .attr("aria-hidden", "true")
                .style({
                  "--lf-table-marks": marksOf(list),
                  "--lf-table-rows": String(list.length),
                  ...(from >= 0 && {
                    "--lf-table-at": String((from + 0.5) / list.length),
                  }),
                }),
            ),
          ),
        ),
      );

    return renderHost(h, (root) =>
      root
        .ref(TableRoot)
        .onMount(Attend({ problems }))
        // What the stylesheet reckons the columns' room from.
        .style({
          "--lf-table-facts": String(facts),
          "--lf-table-answers": String(answers.length),
        })
        .children(
          withKeys(h, rowKeys(takes ? answers : []), (keys) => {
            const draw = (
              node: SourceNode,
            ): ReturnType<typeof renderSource<TableMessage>> =>
              typeof node === "string"
                ? renderSource(h, node)
                : node.tag === "tr"
                  ? drawRow(keys, node)
                  : node === table || /^t(head|body|foot)$/u.test(node.tag)
                    ? renderSource(h, node, {
                        children: [
                          ...node.children.map(draw),
                          node === table && !readonly ? foot : null,
                        ],
                      })
                    : renderSource(h, node);
            return (children ?? []).map(draw);
          }),
        ),
    );
  },
});

export default Table satisfies WidgetComponent;
