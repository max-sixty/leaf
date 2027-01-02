/* lf-table: one question asked of every row of a table the author wrote.
 *
 * The user agrees with most of what the agent recommends, changes the few rows that are
 * wrong, says why on some, and sends what they have. So agreeing is a press of its own, and
 * Done sends only the rows the user answered: a Done that swept in the unread rows would
 * leave a user partway down the list with nothing true to press. Done closes the question
 * whatever rows they leave, since a page may ask only about the rows they care about, and
 * the line under the table still counts those. A row the user answers or clears after Done
 * takes the answers back first, so the question is open until Done sends them as they now
 * stand, at each undo too. No control answers several rows at once.
 *
 * A row counts whether or not it shows. An answer given before a filter or a fold hid its
 * row is still the user's, so Done sends it. The line under the table counts the hidden
 * rows nobody answered apart from those left to answer where the user is. The arrows,
 * Enter and that line's links pass the hidden rows by.
 *
 * Each answer is a column after the author's own, so a row's evidence is read before its
 * recommendation and the page's `td:nth-child()` rules keep their cells. Where the columns don't
 * fit, the stylesheet stacks each row and each mark says its answer beside it.
 *
 * Keys. The rows share one Tab stop, and the row the user is on is the place Leaf's own
 * keys act on, so `c` comments on it. Enter agrees with a row and goes to the next, as
 * Enter does in a spreadsheet, and after the last it lands on Done. It stays on a row the
 * agent recommends nothing for until the user answers it, so nobody holding to Enter passes
 * the rows that need them most. A mark takes no focus, so a press on one leaves the user
 * on its row, for the same keys. Pressing the answer a row has clears it, by its mark or
 * its number, as it does an option.
 *
 * State. `mark` holds each row's ruling by the row's id, so a revision that adds, drops
 * or reorders rows, or changes a recommendation, leaves the user's rulings alone. `done` carries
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
  type WidgetComponent,
  type RenderedKeys,
  renderHost,
  renderSource,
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
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { rowWalkKeys } from "/runtime/lib/keys.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { labelWords } from "/runtime/lib/text-format.js";

// ---------- CANDIDATES ----------
//
// How a user sees what is left in a long table. Nothing here is to land: the maintainer
// picks, and the pick is then written without its switch. Each candidate is on where the
// page's storage names it, as `localStorage["lf-table-count"] = "walk head"`:
//   walk  the walk's number says "34 left" instead of "23 of 50"
//   head  "34 left" stands in the sticky column heads, and goes to the next row left
//   foot  the line with Done and the counts sticks to the window's foot
//   next  Enter goes to the next row left, rather than the next row
//   back  a line above the rows says how far the user got, with a way on from there
//   bar   one sticky bar holds Done, the counts, a track of what is left and Next
const CANDIDATES = (() => {
  try {
    return new Set((localStorage.getItem("lf-table-count") ?? "").split(" "));
  } catch {
    return new Set<string>();
  }
})();

// ---------- The table as its markup and the user's rulings leave it ----------

type Row = Readonly<{ id: string; name: string; recommended: string; ruling: string }>;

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
    const recommended = offered(advised);
    if (advised && !recommended)
      problems.push(`#${id}'s data-recommended, “${advised}”, is none of \`answers\``);
    rows.set(node, {
      id,
      name,
      recommended,
      ruling: offered(units[id]?.detail?.answer),
    });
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
    left: list.filter(({ ruling }) => !ruling),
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
    problems,
  };
}

// ---------- Acting on the rows the view drew ----------

const TableRoot = Renderer.ref<HTMLElement>("Table.root");
const ROW = "tr[data-lf-table-row]";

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
      // CANDIDATE next
      if (
        binding.startsWith("Left") ||
        (binding === "Enter" && CANDIDATES.has("next"))
      ) {
        const all = rows();
        const open = (row: HTMLElement) =>
          row !== from && row.dataset["lfTableRow"] === "left";
        const here = all.findIndex(
          (row) => row === from || row.id === binding.slice(5),
        );
        const next = all.slice(here + 1).find(open) ?? all.find(open);
        if (next) {
          Focus.to(next, "move");
          scrollIntoView(next, { block: binding === "Enter" ? "nearest" : "center" });
          return;
        }
        if (!done) return;
        Focus.to(done, "move");
        scrollIntoView(done, { block: "nearest" });
        return;
      }
      if (binding === "Enter" && done && rows().at(-1) === from) {
        Focus.to(done, "move");
        scrollIntoView(done, { block: "nearest" });
        return;
      }
      // CANDIDATE walk
      const left = () =>
        CANDIDATES.has("walk")
          ? rows().filter((row) => row.dataset["lfTableRow"] === "left").length
          : undefined;
      rowWalk({ id: "table", noun: "Row", rows, from: () => from, left })(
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
  /** CANDIDATES head, back, bar: the way to the next row left. */
  PressedLeft: {},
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

const live = ({ readonly, state }: TableProps) =>
  !readonly && Boolean(state?.mark?.available);

const takeBack = () =>
  RecordAction.make({
    verb: "done",
    detail: { value: null },
    summary: "Took back the answers",
  });

// Gives the row `answer`, or clears the one it has, once the answers Done sent are taken back.
const rule = (props: TableProps, row: Row, answer: string | null) =>
  live(props)
    ? [
        ...(read(props).sent ? [takeBack()] : []),
        RecordAction.make({
          verb: "mark",
          detail: { row: row.id, answer },
          summary: `${answer ?? "Cleared"}: ${row.name}`,
        }),
      ]
    : [];

const rowKeys = (answers: readonly string[]): RenderedKeys<TableMessage> => ({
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
    ...rowWalkKeys("table", "row", (binding) => TableMessage.Walked({ binding })),
  ],
});

export const Table = Html.component({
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
      if (!row?.ruling && !row?.recommended) return $.model;
      return $.run(
        ...(row.ruling ? [] : rule($.props, row, row.recommended)),
        Walk.make({ binding: "Enter" }).pipe(Command.asNoop),
      );
    },
    Walked: ($, { binding }) => $.run(Walk.make({ binding }).pipe(Command.asNoop)),
    PressedLeft: ($) =>
      $.run(Walk.make({ binding: `Left ${$.model.at ?? ""}` }).pipe(Command.asNoop)),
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
      changed,
      done,
      delivered,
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
    const mark = (keys: WidgetKeys, row: Row, answer: string) => {
      const recommended = row.recommended === answer;
      const picked = row.ruling === answer;
      return h.td
        .key(`lf-table:${answer}`)
        .class("lf-table-answer")
        .attr("data-lf-gen", "1")
        .attr("data-lf-answer", answer)
        .children(
          h.span
            .attrs(offerAttributes("span", "lf-table-mark"))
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
              takes && row === stop && recommended && !row.ruling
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

    // CANDIDATES head, back, bar: words that go to the next row left.
    const wayOn = (name: string, says: string) =>
      readonly
        ? null
        : h.button
            .key(name)
            .class(`${name} lf-table-way`)
            .attr("type", "button")
            .attr("data-lf-gen", "1")
            .attr("aria-disabled", left.length ? undefined : "true")
            .on("click", TableMessage.PressedLeft())
            .children(says);
    // CANDIDATE back: how far the user got, above the rows, until every row is answered.
    const back =
      CANDIDATES.has("back") && !readonly && answered.length > 0 && left.length > 0
        ? h.div
            .key("lf-table-back")
            .class("lf-table-back")
            .attr("data-lf-gen", "1")
            .children(
              h.span.children(`You've answered ${answered.length} of ${list.length}. `),
              wayOn("lf-table-on", "Go on"),
            )
        : null;
    // CANDIDATE bar
    const bar =
      CANDIDATES.has("bar") && !readonly
        ? h.div
            .key("lf-table-bar")
            .class("lf-table-bar")
            .attr("data-lf-gen", "1")
            .children(
              actionPress(
                h,
                "commit",
                "lf-table-done",
                undefined,
                { key: "done" },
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
              h.span
                .class("lf-table-bar-count")
                .children(left.length ? `${left.length} left` : "All answered"),
              h.span
                .class("lf-table-track")
                .attr("role", "img")
                .attr("aria-label", `${answered.length} of ${list.length} answered`)
                .children(
                  list.map((row) =>
                    h.span
                      .key(row.id)
                      .attr("data-lf-at", row.id === at ? "" : undefined)
                      .attr("data-lf-table-stop", row.ruling ? "answered" : "left"),
                  ),
                ),
              wayOn("lf-table-next", "Next left"),
            )
        : null;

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
              "data-lf-table-row": row.ruling ? "answered" : "left",
              ...(!readonly && {
                ...keys.field,
                tabindex: row === stop ? "0" : "-1",
                "aria-label": [row.name, ...says].filter(Boolean).join(", "),
                "aria-description": row.ruling
                  ? `answered ${row.ruling}${delivered ? ", delivered" : ""}`
                  : row.recommended && `recommended ${row.recommended}`,
              }),
            }
          : {},
        children: [
          // A stacked row names each fact's column beside it.
          ...node.children.map((cell) =>
            // CANDIDATE head
            node === head && cell === cells[0] && CANDIDATES.has("head")
              ? renderSource(h, cell, {
                  children: [
                    h.span
                      .key("words")
                      .class("lf-table-col")
                      .children(cell.children.map((each) => renderSource(h, each))),
                    wayOn(
                      "lf-table-left",
                      left.length ? `${left.length} left` : "All answered",
                    ),
                  ],
                })
              : typeof cell === "string" || !row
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

    // How many rows stand one way, with a way to the first of them that shows.
    const counted = (rows: readonly Row[], says: string) => {
      if (!rows.length) return null;
      const said = `${rows.length} ${says}`;
      const first = rows.find(shows);
      return h.span
        .key(says)
        .children(first ? h.a.attr("href", `#${first.id}`).children(said) : said);
    };
    // Done opens it, clear of Leaf's own button at the window's bottom right.
    const foot = h.tfoot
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
                  press
                    .attr("aria-pressed", done ? "true" : "false")
                    .attr(
                      "aria-disabled",
                      takes && answered.length > 0 ? undefined : "true",
                    )
                    .on("click", TableMessage.PressedDone())
                    .children("Done"),
              ),
              // What Done sends and leaves, or once pressed what it sent.
              h.div.class("lf-table-sum").children(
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
              list.some(({ recommended }) => recommended)
                ? h.span
                    .class("lf-table-key")
                    .attr("aria-hidden", "true")
                    .children("recommended")
                : null,
            ),
          ),
        ),
      );

    return renderHost(h, (root) =>
      root
        .ref(TableRoot)
        .onMount(Attend({ problems }))
        .attr("data-lf-candidates", [...CANDIDATES].join(" ") || undefined)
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
                          node === table && !readonly && !bar ? foot : null,
                        ],
                      })
                    : renderSource(h, node);
            return [back, bar, ...(children ?? []).map(draw)];
          }),
        ),
    );
  },
});

export default Table satisfies WidgetComponent;
