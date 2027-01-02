/* `<lf-table>` state-machine, view, and `Story.explore` tests. Real-browser layout,
   focus, `ResizeObserver`, and engine checks live in
   `tests/e2e/browser/widgets/table.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { RecordAction } from "/runtime/leaf.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { Table } from "../../packages/table/widgets/lf-table.js";
import { playTest, sceneTest, storyTest } from "./effect-test.mjs";

const FOUR = [
  ["csv", "Delete"],
  ["nav", "Delete"],
  ["tax", null],
  ["pdf", "Keep"],
];

const parse = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content, { declarations: {} });
};

const tableChildren = (
  rows = FOUR,
  { detailsOnNav = false, grouped = false, settled = [] } = {},
) => {
  const tr = ([name, recommended], index) => {
    const rec = recommended ? ` data-recommended="${recommended}"` : "";
    const extra =
      detailsOnNav && name === "nav"
        ? "<details><summary>Which</summary>Move the bar</details>"
        : "";
    const ends = settled.includes(name) ? " settled" : "";
    return `<tr id="${name}"${rec}${ends}><td>${name}</td><td>${index} commits${extra}</td></tr>`;
  };
  const body = grouped
    ? `<tbody><tr><th colspan="2" scope="rowgroup">Old</th></tr>${rows.map(tr).join("")}</tbody>`
    : `<tbody>${rows.map(tr).join("")}</tbody>`;
  return parse(
    `<table><thead><tr><th>Branch</th><th>Unmerged</th></tr></thead>${body}</table>`,
  );
};

// What a press records: the answer, and what FOUR recommends for the row.
const markDetail = (row, answer) => {
  const recommended = answer && Object.fromEntries(FOUR)[row];
  return { row, answer, ...(recommended && { recommended }) };
};

const tableState = ({
  marks = {},
  done = null,
  delivered = false,
  available = true,
} = {}) => ({
  mark: {
    available,
    units: Object.fromEntries(
      Object.entries(marks).map(([row, answer]) => [
        row,
        { detail: markDetail(row, answer) },
      ]),
    ),
  },
  done: done
    ? {
        available,
        action: { id: "d1" },
        detail: { answered: done },
        delivered,
      }
    : { available, action: null, detail: {}, delivered: false },
});

const makeProps = ({
  rows = FOUR,
  marks = {},
  done = null,
  delivered = false,
  available = true,
  answers = "Delete, Keep",
  readonly = false,
  detailsOnNav = false,
  grouped = false,
  settled = [],
} = {}) => ({
  id: "branches",
  attrs: { id: "branches", answers, ...(settled === "all" && { settled: "" }) },
  readonly,
  children: tableChildren(rows, { detailsOnNav, grouped, settled }),
  state: tableState({ marks, done, delivered, available }),
});

const markCmd = (row, answer, summary = `${answer ?? "Cleared"}: ${row}`) =>
  RecordAction.make({ verb: "mark", detail: markDetail(row, answer), summary });

const takeBackCmd = () =>
  RecordAction.make({
    verb: "done",
    detail: { value: null },
    summary: "Took back the answers",
  });

const doneCmd = (answered, changed, left, summary) =>
  RecordAction.make({
    verb: "done",
    detail: { answered, changed, left },
    summary,
  });

const resolveWalk = (s, binding) => {
  const walk = s.pending.find(({ command }) => command.name === "WalkTable");
  assert.ok(walk, `expected pending WalkTable(${binding})`);
  assert.deepEqual(walk.command.args, { binding });
  return s.resolve(walk.command, Component.noop);
};

const nextLeft = Locator.className("lf-table-next");

const ackMounts = (s) => {
  if (s.view.mount) s.expectMount(s.view.mount);
};

const withKeysShown = (scene) => {
  scene.shared(ScopeBindings, {
    "table.agree": ["Enter"],
    "table.answer-1": ["1"],
    "table.answer-2": ["2"],
  });
  scene.shared(AdvertisesKeys, true);
  ackMounts(scene);
};

// ---------- 1. Story: ruling, Enter walk, Done, take-back-once, and clearing ----------

test("Enter agrees and walks, stays on unrecommended rows, and Done sends answered/changed/left", () => {
  storyTest(Table, makeProps(), (s) => {
    s.send({ _tag: "Reached", row: "csv" }).expectNone();
    s.send({ _tag: "Agreed" });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args]),
      [
        [
          RecordAction.key,
          {
            verb: "mark",
            detail: { row: "csv", answer: "Delete", recommended: "Delete" },
            summary: "Delete: csv",
          },
        ],
        ["WalkTable", { binding: "Enter" }],
      ],
    );
    s.resolve(RecordAction, Component.noop);
    resolveWalk(s, "Enter");

    s.props(makeProps({ marks: { csv: "Delete" } }));
    s.send({ _tag: "Reached", row: "nav" }).expectNone();
    s.send({ _tag: "Answered", row: null, answer: "Keep" })
      .expectExact(markCmd("nav", "Keep"))
      .resolve(RecordAction, Component.noop);

    // Enter on already-answered #nav walks without re-recording `mark`.
    s.props(makeProps({ marks: { csv: "Delete", nav: "Keep" } }));
    s.send({ _tag: "Agreed" });
    assert.equal(s.pending.length, 1);
    resolveWalk(s, "Enter");

    // Enter on #tax (no recommendation, no ruling) stays put and records nothing.
    s.send({ _tag: "Reached", row: "tax" }).expectNone();
    s.send({ _tag: "Agreed" }).expectNone();

    // Done records answered, changed, and left; a second press while Done matches is a no-op.
    s.send({ _tag: "PressedDone" })
      .expectExact(
        doneCmd(
          { csv: "Delete", nav: "Keep" },
          ["nav"],
          { tax: null, pdf: "Keep" },
          "1 Delete, 1 Keep",
        ),
      )
      .resolve(RecordAction, Component.noop);

    s.props(
      makeProps({
        marks: { csv: "Delete", nav: "Keep" },
        done: { csv: "Delete", nav: "Keep" },
      }),
    );
    s.send({ _tag: "PressedDone" }).expectNone();

    // A row answered after Done takes answers back first, then marks; the next mark does
    // not take back again, and Done with all rows answered sends `left: {}`.
    s.send({ _tag: "Answered", row: "tax", answer: "Keep" })
      .expectExact(takeBackCmd(), markCmd("tax", "Keep"))
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop);

    s.props(makeProps({ marks: { csv: "Delete", nav: "Keep", tax: "Keep" } }));
    s.send({ _tag: "Answered", row: "pdf", answer: "Keep" })
      .expectExact(markCmd("pdf", "Keep"))
      .resolve(RecordAction, Component.noop);

    // The agent now recommends Keep for #nav, which the user overruled, and Delete for #pdf,
    // where they agreed. Only #nav is changed.
    s.props(
      makeProps({
        rows: FOUR.map(([name, recommended]) => [
          name,
          { nav: "Keep", pdf: "Delete" }[name] ?? recommended,
        ]),
        marks: { csv: "Delete", nav: "Keep", tax: "Keep", pdf: "Keep" },
      }),
    );
    s.send({ _tag: "PressedDone" })
      .expectExact(
        doneCmd(
          { csv: "Delete", nav: "Keep", tax: "Keep", pdf: "Keep" },
          ["nav"],
          {},
          "1 Delete, 3 Keep",
        ),
      )
      .resolve(RecordAction, Component.noop);
  });
});

test("a second press clears a row's answer by pointer or key, taking back Done when needed", () => {
  storyTest(
    Table,
    makeProps({
      marks: { csv: "Keep", nav: "Keep" },
      done: { csv: "Keep", nav: "Keep" },
    }),
    (s) => {
      s.send({ _tag: "Answered", row: "csv", answer: "Keep" })
        .expectExact(takeBackCmd(), markCmd("csv", null, "Cleared: csv"))
        .resolve(RecordAction, Component.noop)
        .resolve(RecordAction, Component.noop);

      s.props(makeProps({ marks: { nav: "Keep" } }));
      s.send({ _tag: "Reached", row: "csv" }).expectNone();
      s.send({ _tag: "Answered", row: null, answer: "Keep" })
        .expectExact(markCmd("csv", "Keep"))
        .resolve(RecordAction, Component.noop);

      s.props(makeProps({ marks: { csv: "Keep", nav: "Keep" } }));
      s.send({ _tag: "Answered", row: null, answer: "Keep" })
        .expectExact(markCmd("csv", null, "Cleared: csv"))
        .resolve(RecordAction, Component.noop);

      s.props(makeProps({ marks: { nav: "Keep" } }));
      s.send({ _tag: "PressedDone" })
        .expectExact(
          doneCmd(
            { nav: "Keep" },
            ["nav"],
            { csv: "Delete", tax: null, pdf: "Keep" },
            "1 Keep",
          ),
        )
        .resolve(RecordAction, Component.noop);

      s.props(makeProps({ marks: { nav: "Keep" }, done: { nav: "Keep" } }));
      s.send({ _tag: "Answered", row: "nav", answer: "Keep" })
        .expectExact(takeBackCmd(), markCmd("nav", null, "Cleared: nav"))
        .resolve(RecordAction, Component.noop)
        .resolve(RecordAction, Component.noop);

      s.props(makeProps({ marks: {} }));
      s.send({ _tag: "PressedDone" }).expectNone();
    },
  );
});

test("a row settled in words isn't left: Enter passes it, Done leaves it out, and a press still answers it", () => {
  const marks = { csv: "Delete", pdf: "Keep" };
  storyTest(Table, makeProps({ marks, settled: ["nav", "tax"] }), (s) => {
    s.send({ _tag: "Reached", row: "nav" }).expectNone();
    s.send({ _tag: "Agreed" });
    assert.equal(s.pending.length, 1);
    resolveWalk(s, "Enter");
    s.send({ _tag: "PressedDone" })
      .expectExact(doneCmd(marks, [], {}, "1 Delete, 1 Keep"))
      .resolve(RecordAction, Component.noop);
    s.props(makeProps({ marks, done: marks, settled: ["nav", "tax"] }));
    s.send({ _tag: "Answered", row: null, answer: "Keep" })
      .expectExact(takeBackCmd(), markCmd("nav", "Keep"))
      .resolve(RecordAction, Component.noop)
      .resolve(RecordAction, Component.noop);
  });
  sceneTest(Table, makeProps({ marks, settled: "all" }), (s) => {
    withKeysShown(s);
    s.expect(Locator.className("lf-table-count")).toHaveText("None left: press Done");
    s.expect(Locator.attr("id", "csv")).toHaveAttribute(
      "data-lf-table-row",
      "answered",
    );
    s.expect(Locator.attr("id", "nav")).toHaveAttribute("data-lf-table-row", "settled");
    s.expect(
      HtmlLocator.role("radio", { name: "Delete: nav, recommended" }),
    ).toHaveAttribute("aria-checked", "false");
  });
});

test("readonly or unavailable tables ignore answer, agree, and Done messages", () => {
  for (const extra of [{ readonly: true }, { available: false }]) {
    storyTest(Table, makeProps({ ...extra, marks: { csv: "Delete" } }), (s) => {
      s.send({ _tag: "Reached", row: "nav" }).expectNone();
      s.send({ _tag: "Answered", row: "nav", answer: "Keep" }).expectNone();
      s.send({ _tag: "PressedDone" }).expectNone();
    });
  }
});

// ---------- 2. Scene: labels, delivered ticks, revisions, badges, hidden rows ----------

test("rows strip <details> from aria-label, describe recommendations and rulings, and render no role=status", () =>
  sceneTest(Table, makeProps({ detailsOnNav: true, grouped: true }), (s) => {
    withKeysShown(s);
    const nav = Locator.attr("id", "nav");
    const tax = Locator.attr("id", "tax");
    s.expect(nav).toHaveAttribute("data-lf-table-row", "left");
    s.expect(nav).toHaveAttribute("aria-label", "nav, Unmerged: 1 commits");
    s.expect(nav).toHaveAttribute("aria-description", "recommended Delete");
    s.expect(tax).toHaveAttribute("aria-description", "");
    s.expect(HtmlLocator.role("status")).toHaveCount(0);

    // Enter badge sits only on the focused (`stop`) unanswered recommended row (#csv).
    s.expect(Locator.attr("data-lf-key-for", "table.agree")).toHaveCount(1);
    s.expect(Locator.attr("id", "csv")).toHaveAttribute("tabindex", "0");
    s.expect(nav).toHaveAttribute("tabindex", "-1");

    // Moving to #tax (unrecommended) removes Enter's badge.
    s.given({ at: "tax", hidden: [] });
    ackMounts(s);
    s.expect(Locator.attr("data-lf-key-for", "table.agree")).toHaveCount(0);
    s.expect(tax).toHaveAttribute("tabindex", "0");

    // Answering #nav updates its description, its mark, and the bar.
    s.props(makeProps({ detailsOnNav: true, grouped: true, marks: { nav: "Keep" } }));
    s.expect(nav).toHaveAttribute("data-lf-table-row", "answered");
    s.expect(nav).toHaveAttribute("aria-description", "answered Keep");
    s.expect(HtmlLocator.role("radio", { name: "Keep: nav" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    s.expect(Locator.className("lf-table-count")).toHaveText("3 left");
    s.expect(nextLeft).toHaveAttribute("href", "#pdf");
    s.expect(HtmlLocator.role("button", { name: "Done" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    s.expect(HtmlLocator.role("button", { name: "Done" })).toHaveAttribute(
      "aria-disabled",
      false,
    );

    // Done matching current rulings sets aria-pressed="true", says so, and goes on counting.
    s.props(
      makeProps({
        detailsOnNav: true,
        grouped: true,
        marks: { nav: "Keep" },
        done: { nav: "Keep" },
      }),
    );
    s.expect(HtmlLocator.role("button", { name: "Done" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    s.expect(Locator.className("lf-table-count")).toHaveText("Sent, 3 left");

    // Clearing marks and Done restores the initial un-done state cleanly.
    s.props(makeProps({ detailsOnNav: true, grouped: true, marks: {} }));
    s.expect(HtmlLocator.role("button", { name: "Done" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    s.expect(HtmlLocator.role("button", { name: "Done" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }));

test("delivered ticks switch from check to delivered with title and aria-description, reverting on take-back", () =>
  sceneTest(
    Table,
    makeProps({ marks: { csv: "Delete", nav: "Keep" }, delivered: false }),
    (s) => {
      withKeysShown(s);
      const checkPicked = (symbol, title, csvDesc, navDesc) => {
        s.expect(Locator.attr("data-lf-symbol", symbol)).toHaveCount(2);
        s.expect(
          HtmlLocator.role("radio", { name: "Delete: csv, recommended" }),
        ).toHaveAttribute("title", title);
        s.expect(HtmlLocator.role("radio", { name: "Keep: nav" })).toHaveAttribute(
          "title",
          title,
        );
        s.expect(Locator.attr("id", "csv")).toHaveAttribute(
          "aria-description",
          csvDesc,
        );
        s.expect(Locator.attr("id", "nav")).toHaveAttribute(
          "aria-description",
          navDesc,
        );
      };

      checkPicked("check", false, "answered Delete", "answered Keep");
      s.props(
        makeProps({
          marks: { csv: "Delete", nav: "Keep" },
          done: { csv: "Delete", nav: "Keep" },
          delivered: false,
        }),
      );
      checkPicked("check", false, "answered Delete", "answered Keep");

      s.props(
        makeProps({
          marks: { csv: "Delete", nav: "Keep" },
          done: { csv: "Delete", nav: "Keep" },
          delivered: true,
        }),
      );
      checkPicked(
        "delivered",
        "Delivered",
        "answered Delete, delivered",
        "answered Keep, delivered",
      );

      s.props(
        makeProps({
          marks: { csv: "Delete", nav: "Delete" },
          done: null,
          delivered: false,
        }),
      );
      s.expect(Locator.attr("data-lf-symbol", "check")).toHaveCount(2);
      s.expect(Locator.attr("data-lf-symbol", "delivered")).toHaveCount(0);
      s.expect(Locator.attr("id", "csv")).toHaveAttribute(
        "aria-description",
        "answered Delete",
      );
    },
  ));

test("rulings, and the recommendations they answered, stay on their row ids through revisions that add, drop, reorder, or flip recommendations", () =>
  sceneTest(Table, makeProps({ marks: { nav: "Keep", pdf: "Keep" } }), (s) => {
    withKeysShown(s);
    const revised = [
      ["csv", "Keep"],
      ["nav", "Keep"],
      ["new", "Delete"],
      ["pdf", "Delete"],
    ];
    s.props(makeProps({ rows: revised, marks: { nav: "Keep", pdf: "Keep" } }));
    s.expect(Locator.attr("id", "csv")).toHaveAttribute("data-lf-table-row", "left");
    s.expect(Locator.attr("id", "nav")).toHaveAttribute(
      "data-lf-table-row",
      "answered",
    );
    s.expect(Locator.attr("id", "new")).toHaveAttribute("data-lf-table-row", "left");
    s.expect(Locator.attr("id", "pdf")).toHaveAttribute(
      "data-lf-table-row",
      "answered",
    );
    s.expect(HtmlLocator.role("radio", { name: "Keep: nav" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    s.expect(
      HtmlLocator.role("radio", { name: "Keep: pdf, recommended" }),
    ).toHaveAttribute("aria-checked", "true");

    // An answer removed from `answers` no longer counts as a ruling.
    s.props(
      makeProps({
        rows: [
          ["csv", "Delete"],
          ["nav", "Delete"],
          ["new", "Delete"],
          ["pdf", "Delete"],
        ],
        answers: "Delete, Archive",
        marks: { nav: "Keep", pdf: "Archive" },
      }),
    );
    s.expect(Locator.attr("id", "nav")).toHaveAttribute("data-lf-table-row", "left");
    s.expect(Locator.attr("id", "pdf")).toHaveAttribute(
      "data-lf-table-row",
      "answered",
    );
  }));

test("hidden rows stay counted and sent by Done, split hidden unanswered from visible left, and shift tabindex", () =>
  sceneTest(Table, makeProps({ marks: { csv: "Keep", pdf: "Keep" } }), (s) => {
    withKeysShown(s);
    s.given({ at: null, hidden: ["csv", "tax"] });
    ackMounts(s);
    // Next goes to a visible row, and the hidden ones are counted apart.
    s.expect(Locator.className("lf-table-count")).toHaveText("1 left · 1 hidden");
    s.expect(nextLeft).toHaveAttribute("href", "#nav");
    // Focus stop moves to the first visible unanswered row (#nav).
    s.expect(Locator.attr("id", "nav")).toHaveAttribute("tabindex", "0");
    s.expect(Locator.attr("id", "csv")).toHaveAttribute("tabindex", "-1");

    // Clicking Done still sends hidden answered #csv alongside visible #pdf.
    s.click(HtmlLocator.role("button", { name: "Done" }))
      .expectExact(
        doneCmd(
          { csv: "Keep", pdf: "Keep" },
          ["csv"],
          { nav: "Delete", tax: null },
          "2 Keep",
        ),
      )
      .resolve(RecordAction, Component.noop);
  }));

test("the bar counts what is left, goes round to the next of them, and points to Done at none", () =>
  sceneTest(Table, makeProps({ marks: { nav: "Delete" } }), (s) => {
    withKeysShown(s);
    const count = Locator.className("lf-table-count");
    // From #tax the next row left is #pdf, and from #pdf it comes round to #csv.
    s.given({ at: "tax", hidden: [] });
    ackMounts(s);
    s.expect(count).toHaveText("3 left");
    s.expect(nextLeft).toHaveAttribute("href", "#pdf");
    s.given({ at: "pdf", hidden: [] });
    ackMounts(s);
    s.expect(nextLeft).toHaveAttribute("href", "#csv");
    // A screen reader hears the count rather than a mark for each row.
    s.expect(Locator.className("lf-table-track")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    const marks = { csv: "Delete", nav: "Delete", tax: "Keep", pdf: "Keep" };
    s.props(makeProps({ marks }));
    s.expect(count).toHaveText("None left: press Done");
    s.expect(nextLeft).toHaveCount(0);
    s.props(makeProps({ marks, done: marks }));
    s.expect(count).toHaveText("Sent, none left");
  }));

// ---------- 3. HtmlPlay: real clicks wired to RecordAction ----------

test("HtmlPlay clicks on answer marks and Done button dispatch RecordAction in order", () => {
  const recorded = [];
  const layer = RecordAction.toLayer((args) => {
    recorded.push(args);
    return Effect.succeed("admitted");
  });
  return playTest(
    Table,
    makeProps({ marks: { csv: "Delete" } }),
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        yield* play.click(HtmlLocator.role("radio", { name: "Keep: nav" }));
        yield* play.click(HtmlLocator.role("button", { name: "Done" }));
        yield* TestHost.settle;
        assert.deepEqual(recorded, [
          {
            verb: "mark",
            detail: { row: "nav", answer: "Keep", recommended: "Delete" },
            summary: "Keep: nav",
          },
          {
            verb: "done",
            detail: {
              answered: { csv: "Delete" },
              changed: [],
              left: { nav: "Delete", tax: null, pdf: "Keep" },
            },
            summary: "1 Delete",
          },
        ]);
      }),
    { layer },
  );
});

// ---------- 4. Exhaustive Story.explore state-space invariants ----------

test("Story.explore: Done idempotence, no-spurious-take-back, and Done partition invariants hold across every gesture interleaving", () => {
  const rowIds = FOUR.map(([id]) => id).sort();
  const recById = Object.fromEntries(FOUR);

  for (const initial of [
    { name: "unsent", props: makeProps({ marks: { csv: "Delete" } }), sent: false },
    {
      name: "sent",
      props: makeProps({
        marks: { csv: "Delete", nav: "Keep" },
        done: { csv: "Delete", nav: "Keep" },
      }),
      sent: true,
    },
    { name: "empty", props: makeProps({ marks: {} }), sent: false },
  ]) {
    const explored = Story.explore(Table, initial.props, {
      messages: [
        { _tag: "Reached", row: "csv" },
        { _tag: "Reached", row: "nav" },
        { _tag: "Reached", row: "tax" },
        { _tag: "Hid", rows: ["csv", "tax"] },
        { _tag: "Hid", rows: [] },
        { _tag: "Answered", row: null, answer: "Delete" },
        { _tag: "Answered", row: "tax", answer: "Keep" },
        { _tag: "Agreed" },
        { _tag: "PressedDone" },
      ],
      commands: [
        [{ name: "WalkTable" }, { success: () => [Component.noop] }],
        [RecordAction, { success: () => ["admitted"] }],
      ],
      invariant: ({ pending }) => {
        const actions = pending
          .filter(({ command }) => command.name === RecordAction.key)
          .map(({ command }) => command.args);
        const takeBacks = actions.filter(
          (a) => a.verb === "done" && a.detail.value === null,
        );
        const dones = actions.filter(
          (a) => a.verb === "done" && a.detail.value !== null,
        );

        // When Done is not in force, take-back is never emitted; when Done IS in force,
        // PressedDone never re-submits Done while it still stands.
        if (!initial.sent) {
          assert.equal(takeBacks.length, 0);
        } else {
          assert.equal(dones.length, 0);
        }

        // Every Done submission partitions all rows cleanly and never submits 0 answers.
        for (const done of dones) {
          const answeredKeys = Object.keys(done.detail.answered);
          const leftKeys = Object.keys(done.detail.left);
          assert.ok(answeredKeys.length > 0, "Done never submits 0 answers");
          assert.deepEqual([...answeredKeys, ...leftKeys].sort(), rowIds);
          for (const id of done.detail.changed) {
            assert.ok(id in done.detail.answered);
            assert.ok(recById[id] && done.detail.answered[id] !== recById[id]);
          }
        }
      },
      depth: 4,
    });
    assert.ok(
      explored.states >= 15,
      `${initial.name}: explored ${explored.states} states`,
    );
  }
});
