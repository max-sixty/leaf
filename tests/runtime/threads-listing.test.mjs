/* Threads' view reads the page where it names what a draft or a thread is about and
   where it orders the drafts, so it follows the page as the walk tells it a script
   redrew it. */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Atom, Effect, Html, Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { PanelEvents } from "/runtime/panel/panel-events.js";
import { threadsListView } from "/runtime/panel/threads-list.js";
import { createThreads } from "/runtime/panel/threads.js";
import { answering } from "./acts.mjs";
import { clearDraft, commentContext, saveDraft } from "/runtime/records/drafts.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";

const boot = useBoot();
const { panelStore, standingPanel } = panelFixtures(boot);

const ThreadsList = Html.component({
  name: "ThreadsListingViewHost",
  props: Schema.Record(Schema.String, Schema.Unknown),
  model: Schema.Struct({}),
  message: PanelEvents,
  events: PanelEvents,
}).make({
  init: () => ({}),
  update: ($, event) => $.emit(event),
  view: (h) => threadsListView(h, h.props),
});

const comment = (/** @type {string} */ id) => ({
  id,
  seq: 1,
  ts: "2026-12-02T12:00:00+00:00",
  author: "user",
  revision: 1,
  kind: "comment",
  text: "Is this right?",
  attention: true,
  content_version: id,
});

/** Threads' list, as the panel reads it. */
async function threadsView() {
  await standingPanel();
  const threads = answering(createThreads, {}, boot.context);
  const view = Atom.make((get) => threads.list(get));
  let latest;
  let heard = () => {};
  const stop = documentRuntime.registry.subscribe(
    view,
    (props) => {
      latest = props;
      heard();
    },
    { immediate: true },
  );
  return {
    read: () => latest,
    // Resolves once the view reads anew.
    changed: () => new Promise((resolve) => (heard = () => resolve(undefined))),
    stop,
  };
}

test("Threads names and orders what it lists by the page as a script redraws it", async () => {
  document.body.innerHTML =
    '<main><section id="s1"><h2>First</h2><p>One</p></section>' +
    '<section id="s2"><h2>Second</h2><p>Two</p></section></main>';
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                servedThread([comment("on-s2")], { anchor: { element: "s2" } }),
              ],
            },
          },
        },
      },
    }),
  );
  const drafts = ["s1", "s2"].map((section) => commentContext(`draft-${section}`));
  drafts.forEach((context, at) =>
    saveDraft(context, "Unsent words", { anchor: { element: `s${at + 1}` } }),
  );
  const listing = await threadsView();
  const drafted = () =>
    listing.read().drafts.map(({ context, about }) => [context, about]);
  try {
    assert.deepEqual(drafted(), [
      [drafts[0], "§ section · First"],
      [drafts[1], "§ section · Second"],
    ]);

    // Rename the second section's heading, and move the first section after it.
    const renames = async (words) => {
      const redrawn = listing.changed();
      document.querySelector("#s2 h2").textContent = words;
      document.querySelector("main").append(document.getElementById("s1"));
      await redrawn;
    };
    await renames("Renamed");
    assert.deepEqual(drafted(), [
      [drafts[1], "§ section · Renamed"],
      [drafts[0], "§ section · First"],
    ]);

    // Its search follows the page's names too.
    panelStore().setQuery("reworded");
    assert.deepEqual(listing.read().open, []);
    await renames("Reworded");
    assert.deepEqual(
      listing.read().open.map(({ key }) => key),
      ["on-s2"],
    );
  } finally {
    listing.stop();
    drafts.forEach(clearDraft);
    applicationState.adopt(servedState());
    document.body.replaceChildren();
  }
});

test("only an open thread says New in Threads", async () => {
  document.body.innerHTML = "<main><p>Paragraph</p></main>";
  const open = { ...comment("open-msg"), author: "agent", text: "Window long enough?" };
  const closed = {
    ...comment("closed-msg"),
    author: "agent",
    seq: 2,
    text: "Room booked?",
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                servedThread([open], { unread: { "open-msg": "open-msg" } }),
                servedThread([closed], {
                  unread: { "closed-msg": "closed-msg" },
                  resolved: {
                    id: "close",
                    author: "user",
                    seq: 3,
                    ts: "2026-12-02T12:01:00+00:00",
                  },
                }),
              ],
            },
          },
        },
      },
    }),
  );
  const listing = await threadsView();
  panelStore().toggleUnfolded("resolved");
  try {
    const props = listing.read();
    assert.deepEqual(
      [
        props.open.length,
        props.open[0].unread,
        props.resolved.length,
        props.resolved[0].unread,
      ],
      [1, true, 1, false],
    );
    const markSel = Locator.attr("class", "lf-unread-dot");
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ThreadsList, props);
      const openRow = s.get(Locator.attr("data-lf-key", "open-msg"));
      const closedRow = s.get(Locator.attr("data-lf-key", "closed-msg"));
      assert.equal(openRow.attrs["data-lf-unread"], "");
      assert.equal(Locator.textOf(Locator.get(openRow, markSel)), "New\u00a0");
      assert.equal(closedRow.attrs["data-lf-resolved"], "");
      assert.equal(closedRow.attrs["data-lf-unread"], undefined);
      assert.equal(Locator.textOf(Locator.get(closedRow, markSel)), "");
    }).pipe(Effect.scoped, Effect.runSync);
  } finally {
    panelStore().toggleUnfolded("resolved");
    listing.stop();
    applicationState.adopt(servedState());
    document.body.replaceChildren();
  }
});
