/* Threads' view reads the page where it names what a draft or a thread is about and
   where it orders the drafts, so it follows the page as the walk tells it a script
   redrew it. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { INITIAL_PANEL_STATE } from "/runtime/panel/panel-state.js";
import { createThreadsController } from "/runtime/panel/threads-controller.js";
import { clearDraft, commentContext, saveDraft } from "/runtime/records/drafts.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";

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

/** Threads' view of the list, as the panel reads it, searching for `query`. */
function threadsView(/** @type {string} */ query) {
  const controller = createThreadsController({
    stateAtom: Atom.make({ ...INITIAL_PANEL_STATE, query }),
  });
  const view = Atom.make((get) => controller.threadsProps(get));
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
                servedThread([comment("on-s2")], { anchor: { section: "s2" } }),
              ],
            },
          },
        },
      },
    }),
  );
  const drafts = ["s1", "s2"].map((section) => commentContext(`draft-${section}`));
  drafts.forEach((context, at) =>
    saveDraft(context, "Unsent words", { anchor: { section: `s${at + 1}` } }),
  );
  const listing = threadsView("");
  const search = threadsView("renamed");
  const drafted = () =>
    listing.read().drafts.map(({ context, about }) => [context, about]);
  try {
    assert.deepEqual(drafted(), [
      [drafts[0], "§ section · First"],
      [drafts[1], "§ section · Second"],
    ]);
    assert.deepEqual(search.read().open, []);

    // Rename the second section's heading, and move the first section after it.
    const redrawn = Promise.all([listing.changed(), search.changed()]);
    document.querySelector("#s2 h2").textContent = "Renamed";
    document.querySelector("main").append(document.getElementById("s1"));
    await redrawn;

    assert.deepEqual(drafted(), [
      [drafts[1], "§ section · Renamed"],
      [drafts[0], "§ section · First"],
    ]);
    assert.deepEqual(
      search.read().open.map(({ key }) => key),
      ["on-s2"],
    );
  } finally {
    listing.stop();
    search.stop();
    drafts.forEach(clearDraft);
    applicationState.adopt(servedState());
    document.body.replaceChildren();
  }
});
