import assert from "node:assert/strict";
import test from "node:test";
import { readPageControls } from "/runtime/base/page-controls.js";
import "/runtime/panel/page-about.js";
import { PAGE_PROTOCOL } from "/runtime/state/kernel-facts.js";
import { runtimeAtoms } from "/runtime/state/context.js";

// What each row of About copies, by its key, over a page whose state atoms hold `values`.
/** @param {Partial<Record<keyof typeof runtimeAtoms, unknown>>} values */
const copied = (values) => {
  const held = new Map(
    Object.entries(values).map(([name, value]) => [
      runtimeAtoms[/** @type {keyof typeof runtimeAtoms} */ (name)],
      value,
    ]),
  );
  const get = /** @type {any} */ ((/** @type {any} */ atom) => held.get(atom) ?? null);
  return Object.fromEntries(
    readPageControls(get).map(({ key, copies }) => [key, copies]),
  );
};

const held = {
  agent: "Claude",
  claim_session: "5cbebdab-029d-4fab-9c35-3ec68cb7c35d",
  session_name: "Fix the build",
  session_cwd: "/Users/me/workspace/api",
  session_alive: true,
  layer: { generation: "0" },
};

test("the agent session row names the session the page's comments reach", () => {
  assert.equal(
    copied({ state: held }).claimant,
    [
      "Agent session",
      "agent: Claude",
      "name: Fix the build",
      "id: 5cbebdab-029d-4fab-9c35-3ec68cb7c35d",
      "directory: /Users/me/workspace/api",
      "running: true",
    ].join("\n"),
  );
});

test("a session with no name copies none, and one that ended says so", () => {
  const ended = { ...held, session_name: null, session_alive: false };
  const { claimant } = copied({ state: ended });
  assert.ok(!claimant.includes("name:"));
  assert.ok(claimant.endsWith("running: false"));
});

test("the page's version and Leaf's stand in a row each", () => {
  const { page, leaf } = copied({
    state: {
      ...held,
      layer: { generation: "0", producer: { commit: "0c61940995a3" } },
    },
    revision: 8,
    revisionLabels: { 8: "Draft after v3" },
    seq: 63,
  });
  assert.equal(
    page,
    [
      "Page version",
      `url: ${location.href}`,
      "version: Draft after v3",
      "revision: 8",
      `protocol: ${PAGE_PROTOCOL}`,
      "event sequence: 63",
    ].join("\n"),
  );
  assert.equal(leaf, "Leaf version\ncommit: 0c61940995a3");
});

test("a page that has no state names only what its document says", () => {
  const rows = copied({});
  assert.equal(
    rows.page,
    `Page version\nurl: ${location.href}\nprotocol: ${PAGE_PROTOCOL}`,
  );
  for (const key of ["claimant", "preview", "leaf"]) assert.ok(!(key in rows));
});
