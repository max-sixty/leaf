/* Widget projection & settlement invariants running on Leaf's Effect UI Seat backed by
   live server `foldPage`:
   - independent user + agent verbs folding on one widget and undo keeping DOM identity
   - parent `move` ordering before destination `choose` selection clearing moved member
   - container and part widgets keeping same-named verbs independent
   - pre-logged suggestion decisions retiring prose slots & nested settled labels at load
   - undo taking back a decision carried across a revision
   - incremental settlement readings matching a fresh reading across decisions, edits, moves */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { placeThreads } from "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { readWidget } from "/runtime/check-api.js";
import { renderHost, renderSource, widgetProps } from "/runtime/effect-widget.js";
import { addressableLabel } from "/runtime/readings/addressable-names.js";
import { pageText, says, settledAway } from "/runtime/readings/passages.js";
import { placedThread } from "/runtime/records/thread/anchor-placement.js";
import { adoptRegistry, registry } from "/runtime/state/registry.js";
import { mountTree } from "./mount-tree.mjs";
import { createProjectedPage, settleProjection } from "./served-projection.mjs";
import { defineTestWidget } from "./test-widgets.mjs";

/** Verbatim authored-children wrapper (mirrors `tests/fixtures/widgets/authored-wrapper.ts`). */
const makeAuthoredWrapper = (name) =>
  Html.component({
    name,
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      renderHost(h, (root) => root.children(renderSource(h, h.props.children ?? []))),
  });

const partDecl = (more) => ({
  description: "Part of an owner's layout.",
  attributes: { properties: {}, required: ["id"] },
  content: "members",
  ...more,
});

const OWNED_PARTS = {
  "lf-owner": partDecl({
    verbatim: true,
    verbs: { move: { unit: "unit", record: { kind: "position", within: "lf-zone" } } },
  }),
  "lf-zone": partDecl({ owners: ["lf-owner"] }),
  "lf-piece": partDecl({ owners: ["lf-zone"], content: "markup" }),
};

const verbStateOf = (widgetId) =>
  readWidget(document.getElementById(widgetId), readAtom).state;

test("a user verb and an agent verb fold independently on one widget and undo restores authored state in place", async (t) => {
  const html =
    '<main><h1 id="tally-title">Squirrel baffles</h1>' +
    '<lf-tally-probe id="tally-fitted" count="2"><pre>Baffles fitted.</pre></lf-tally-probe>' +
    '<lf-tally-probe id="tally-seen" count="0"><pre>Nothing this week.</pre></lf-tally-probe></main>';
  const count = { type: "string", pattern: "^[0-9]+$" };
  const page = createProjectedPage({
    declarations: {
      "lf-tally-probe": {
        description: "A test widget with independent user and agent value verbs.",
        attributes: { properties: { count, seen: count }, required: ["id"] },
        content: "markup",
        verbatim: true,
        verbs: {
          set: { unit: "widget", record: { kind: "value", attr: "count" } },
          observe: {
            writer: "agent",
            unit: "widget",
            record: { kind: "value", attr: "seen" },
          },
        },
      },
    },
    html,
  });
  defineTestWidget("lf-tally-probe", makeAuthoredWrapper("TallyProbe"));

  page.action("tally-fitted", "set", { value: "7" });
  page.report("tally-fitted", "observe", { value: "9" });
  const seenSet = page.action("tally-seen", "set", { value: "5" });
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  const fitted = host.querySelector("#tally-fitted");
  const seen = host.querySelector("#tally-seen");
  assert.equal(fitted.getAttribute("count"), "7");
  assert.equal(fitted.getAttribute("seen"), "9");
  assert.equal(seen.getAttribute("count"), "5");

  const kept = verbStateOf("tally-fitted");
  assert.deepEqual([kept.set?.value, kept.observe?.value], ["7", "9"]);

  // Undo restores `#tally-seen`'s authored `count="0"` while preserving its DOM node.
  page.withdraw(seenSet.id);
  page.adopt();
  await settleProjection();
  assert.equal(seen.getAttribute("count"), "0");
  assert.equal(seen, host.querySelector("#tally-seen"));
  assert.equal(fitted.getAttribute("count"), "7");
  assert.equal(fitted.getAttribute("seen"), "9");
});

test("parent move executes before destination renders selection and clears moved member", async (t) => {
  const html =
    '<main><lf-owner id="owner"><lf-zone id="north">' +
    '<lf-piece id="piece" selected>Piece</lf-piece></lf-zone>' +
    '<lf-zone id="south"></lf-zone></lf-owner></main>';
  const page = createProjectedPage({
    declarations: {
      ...OWNED_PARTS,
      "lf-zone": {
        ...OWNED_PARTS["lf-zone"],
        attributes: {
          properties: { invalidated: { type: "boolean" } },
          required: ["id"],
        },
        verbs: {
          choose: { unit: "widget", record: { kind: "attribute", attr: "selected" } },
        },
      },
      "lf-piece": {
        ...OWNED_PARTS["lf-piece"],
        attributes: { properties: { selected: { type: "boolean" } }, required: ["id"] },
      },
    },
    modules: ["lf-owner", "lf-zone"],
    html,
  });
  const [{ default: Owner }, { default: Zone }] = await Promise.all([
    import("../fixtures/widgets/member-owner.ts"),
    import("../fixtures/widgets/selection-zone.ts"),
  ]);
  defineTestWidget("lf-owner", Owner);
  defineTestWidget("lf-zone", Zone);

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  page.adopt();
  await settleProjection();

  const piece = () => host.querySelector("#piece");
  assert.equal(piece().getAttribute("selected"), "");

  page.action("owner", "move", { unit: "piece", value: "south", rank: "1" });
  page.adopt();
  await settleProjection();
  assert.equal(host.querySelector("#south > #piece"), piece());
  assert.equal(piece().hasAttribute("selected"), false);
});

test("container and part widgets keep same-named verbs independent", async (t) => {
  const html =
    '<main><h1>Owned coordinates</h1><lf-owner id="owner">' +
    '<lf-zone id="zone-a"><lf-piece id="piece" pinned="no">Piece</lf-piece></lf-zone>' +
    '<lf-zone id="zone-b"></lf-zone></lf-owner></main>';
  const page = createProjectedPage({
    declarations: {
      ...OWNED_PARTS,
      "lf-piece": {
        ...OWNED_PARTS["lf-piece"],
        attributes: {
          properties: { pinned: { type: "string" } },
          required: ["id", "pinned"],
        },
        verbatim: true,
        verbs: {
          move: { unit: "widget", record: { kind: "value", attr: "pinned" } },
        },
      },
    },
    modules: ["lf-owner", "lf-piece"],
    html,
  });
  const { default: Owner } = await import("../fixtures/widgets/member-owner.ts");
  defineTestWidget("lf-owner", Owner);
  defineTestWidget("lf-piece", makeAuthoredWrapper("PinnedPiece"));

  page.action("owner", "move", { unit: "piece", value: "zone-b", rank: "0i" });
  page.action("piece", "move", { value: "yes" });
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  assert.ok(host.querySelector("#zone-b > #piece"));
  assert.equal(host.querySelector("#piece").getAttribute("pinned"), "yes");

  const ownerMove = verbStateOf("owner").move;
  const pieceMove = verbStateOf("piece").move;
  assert.deepEqual(
    [ownerMove?.units?.piece?.action, pieceMove?.action],
    ["move", "move"],
  );
});

test("pre-logged suggestion decisions retire prose slots and nested settled labels at initial load", async (t) => {
  const html = `<main>
<h1 id="h">Session transport</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<lf-suggestion id="sug-swap">
  <lf-old id="was">
    <section id="old-group-decision"><h2>How should sessions travel?</h2>
    <lf-options id="old-group" settled>
      <lf-option id="old-lax" label="Lax cookie" selected><strong>Lax cookie</strong> The way it stands.</lf-option>
    </lf-options></section>
  </lf-old>
  <lf-new id="now"><p id="p-now">A bearer header, settled elsewhere.</p></lf-new>
</lf-suggestion>
</main>`;

  const page = createProjectedPage({ html });
  const [{ default: Suggestion }, { default: Options }] = await Promise.all([
    import("../../browser/widgets/lf-suggestion.ts"),
    import("../../packages/default/widgets/lf-options.ts"),
  ]);
  defineTestWidget("lf-suggestion", Suggestion);
  defineTestWidget("lf-options", Options);

  const proseComment = page.comment("About the old prose.", {
    anchor: { element: "replace", quote: "Refill every feeder each morning." },
  });
  const labelComment = page.comment("About the retired label.", {
    anchor: { element: "sug-swap", quote: "Settled: Lax cookie" },
  });
  page.action("sug-refill", "decide", { outcome: "accept" });
  page.action("sug-swap", "decide", { outcome: "accept" });
  const adopted = page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  assert.equal(
    host.querySelector("#sug-refill").getAttribute("data-lf-state"),
    "accept",
  );
  assert.equal(
    host.querySelector("#sug-refill lf-old").hasAttribute("data-lf-retired"),
    true,
  );
  assert.equal(host.querySelector("#sug-swap").getAttribute("data-lf-state"), "accept");
  assert.equal(
    host.querySelector("#sug-swap lf-old").hasAttribute("data-lf-retired"),
    true,
  );
  assert.equal(
    host.querySelector("#old-group .lf-settled [data-lf-said]")?.textContent,
    "Settled: Lax cookie",
  );
  assert.equal(settledAway(readAtom, host.querySelector("#sug-refill lf-old")), true);
  assert.equal(settledAway(readAtom, host.querySelector("#sug-swap lf-old")), true);

  // Passage threads anchored to the retired prose slot and retired settled label both
  // resolve as changed (`!entry.range && entry.place !== null`, matching `"Changed"` in
  // the thread quote head).
  const threads = adopted.browser.views[String(page.doc.revision)].thread.threads;
  placeThreads({ threads, pending: null, saved: [] });
  for (const id of [proseComment.id, labelComment.id]) {
    const entry = placedThread(readAtom, id);
    assert.ok(entry, `placement exists for ${id}`);
    assert.ok(entry.place, `anchor element still stands for ${id}`);
    assert.equal(entry.range ?? null, null, `retired quote for ${id} should not match`);
  }
});

test("undo takes back a decision carried into a later revision", async (t) => {
  const rev1 = `<main><h1>Plan</h1>
<lf-group id="cz-ask" label="Which comes first?"><h2 id="cz-ask-h">Which comes first?</h2>
  <lf-options id="cz-options">
    <lf-option id="cz-flag">Flag</lf-option>
    <lf-option id="cz-backfill">Backfill</lf-option>
  </lf-options>
</lf-group></main>`;
  const rev2 = rev1.replace("<h1>Plan</h1>", "<h1>Plan</h1><p>Context added.</p>");

  const page = createProjectedPage({ html: rev1 });
  const { default: Options } =
    await import("../../packages/default/widgets/lf-options.ts");
  defineTestWidget("lf-options", Options);

  const chosen = page.action("cz-options", "choose", { value: ["cz-flag"] });
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  let tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();
  assert.equal(host.querySelector("#cz-flag").hasAttribute("selected"), true);

  // Next revision stages updated markup and carries the earlier decision forward.
  page.stage(rev2, page.doc.revision + 1);
  page.adopt();
  tree.close();
  tree = mountTree(host, page.nodes);
  await settleProjection();
  assert.equal(host.querySelector("#cz-flag").hasAttribute("selected"), true);

  // Undoing the revision 1 action clears the carried decision in revision 2.
  page.withdraw(chosen.id);
  page.adopt();
  await settleProjection();
  assert.equal(host.querySelectorAll("#cz-options lf-option[selected]").length, 0);
});

test("settlement incremental reading matches a fresh reading across decisions, edits, and moves", async (t) => {
  const html = `<main>
<h1 id="t">Settled parts</h1>
<section id="a"><h2 id="a-h">First</h2><p id="a-p">Before
<lf-suggestion id="sug-a"><lf-old>old words</lf-old><lf-new>new words</lf-new></lf-suggestion>
after.</p></section>
<section id="b"><h2 id="b-h">Second</h2>
<lf-suggestion id="sug-b"><lf-old><p id="b-old">Gone paragraph.</p></lf-old></lf-suggestion>
<p id="b-p">Stays here.</p></section>
<p id="frame-p">Outside every section.</p>
</main>`;
  const READ_IDS = [
    "a",
    "a-h",
    "a-p",
    "sug-a",
    "b",
    "b-h",
    "sug-b",
    "b-old",
    "b-p",
    "frame-p",
  ];
  const page = createProjectedPage({ html });
  const { default: Suggestion } =
    await import("../../browser/widgets/lf-suggestion.ts");
  defineTestWidget("lf-suggestion", Suggestion);

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes);
  t.after(() => {
    tree.close();
    host.remove();
  });
  page.adopt();
  await settleProjection();

  const readAll = () => {
    const elements = READ_IDS.map((id) => {
      const found = document.getElementById(id);
      assert.ok(found, `missing #${id}`);
      return found;
    });
    const { raw, fences, segments } = pageText();
    return JSON.stringify({
      page: [
        raw,
        fences,
        segments.map(({ node, start, end }) => [node.data, start, end]),
      ],
      says: elements.map((at) => says(at)),
      labels: elements.map((at) => addressableLabel(at)),
      away: elements.map((at) => settledAway(readAtom, at)),
    });
  };

  let freshIndex = 0;
  const assertMatchesFresh = (step) => {
    const scoped = readAll();
    adoptRegistry({
      ...registry,
      $layer: { ...registry.$layer, identity: `fresh-settlement-${++freshIndex}` },
    });
    const fresh = readAll();
    assert.equal(scoped, fresh, step);
  };

  let acceptB = null;
  const steps = [
    [
      "accept a",
      () => {
        page.action("sug-a", "decide", { outcome: "accept" });
        page.adopt();
      },
    ],
    [
      "accept b",
      () => {
        acceptB = page.action("sug-b", "decide", { outcome: "accept" });
        page.adopt();
      },
    ],
    [
      "undo b",
      () => {
        page.withdraw(acceptB.id);
        page.adopt();
      },
    ],
    [
      "words written outside",
      () => {
        document.getElementById("b-p").firstChild.data = "Stays put.";
      },
    ],
    [
      "the suggestion moves",
      () => {
        document.getElementById("a").append(document.getElementById("sug-b"));
      },
    ],
    [
      "reject b where it stands now",
      () => {
        page.action("sug-b", "decide", { outcome: "reject" });
        page.adopt();
      },
    ],
  ];

  for (const [step, change] of steps) {
    change();
    await settleProjection();
    assertMatchesFresh(step);
    if (step === "accept a") {
      assert.equal(says(document.getElementById("a-p")).includes("old words"), false);
    }
  }
});
