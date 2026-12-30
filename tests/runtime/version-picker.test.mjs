/* What Versions lists and offers of the versions the server states
   (features/version-picker.ts): their order, which one Compare starts from, and the
   words of Open latest. */
import assert from "node:assert/strict";
import test from "node:test";
import { servedState } from "../served.mjs";

// A page opened at one version's own address, which stays on that version.
history.replaceState(null, "", "/versions/v1.html");
await import("./boot.mjs");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { versionsAtom } = await import("/runtime/features/version-picker.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");

const versions = Array.from({ length: 10 }, (_, at) => ({
  version: at + 1,
  revision: at + 1,
  url: `/versions/v${at + 1}.html`,
  ts: `2026-12-${String(at + 10).padStart(2, "0")}T18:00:00.000Z`,
}));
let taken = 0;

/** Versions as a page pinned to `shown` of the ten reads them. @param {number} shown */
const pinnedTo = (shown) => {
  const answer = servedState({
    taken: (taken += 1),
    versions,
    active: { revision: 10, version: 10, url: "/versions/v10.html", label: "v10" },
  });
  // The one view the fixture serves, as the server folds it for `shown`.
  const [view] = Object.values(answer.browser.views);
  answer.browser.views = {
    [shown]: { ...view, basis: { ...view.basis, revision: shown } },
  };
  const pinned = {
    ...applicationState.peek().document,
    live: false,
    revision: shown,
    stamp: shown,
    registry: {},
    authored: new Map(),
    descriptors: new Map(),
  };
  assert.equal(applicationState.adopt(answer, pinned), true);
  return readAtom(versionsAtom);
};

test("versions run newest first past v9, and each page starts from the one before it", () => {
  const newest = pinnedTo(10);
  assert.deepEqual(
    newest.rows.map(({ version, comparable }) => [version, comparable]),
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((version) => [version, version !== 10]),
  );
  assert.equal(newest.selection.offered, 9);
  assert.equal(newest.latest.news, false);
  assert.equal(newest.rows[0].ts, versions[9].ts);
  assert.match(newest.rows[0].date, /Dec 19 \d+:\d+/);

  const oldest = pinnedTo(1);
  assert.equal(oldest.selection.offered, null);
  assert.equal(oldest.latest.label, "Open latest · v10");
});
