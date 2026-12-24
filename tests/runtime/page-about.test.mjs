import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { readPageControls } from "/runtime/base/page-controls.js";
import { clockTime } from "/runtime/lib/clock-time.js";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import {
  AboutEvents,
  AboutMessage,
  AboutPage,
  AboutRows,
  DismissAbout,
} from "/runtime/panel/page-about.js";
import { PresentCopy } from "/runtime/transport/copy-control.js";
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
  layer: { identity: "0" },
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
      layer: { identity: "0", producer: { commit: "0c61940995a3" } },
    },
    revision: 8,
    revisionLabels: { 8: "Draft after v3" },
  });
  assert.equal(
    page,
    [
      "Page version",
      `url: ${location.href}`,
      "version: Draft after v3",
      "revision: r8",
      `protocol: ${PAGE_PROTOCOL}`,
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

/** @param {any[]} rows @param {(s: any) => void} steps */
const drawn = (rows, steps) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AboutPage, { returnTo: null });
    s.shared(AboutRows, rows)
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true });
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("closing hands the user back once, and the dialog's own close ends the opening", () =>
  Effect.gen(function* () {
    const returnTo = document.createElement("button");
    const story = yield* Story.make(AboutPage, { returnTo });
    story
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true })
      .send(AboutMessage.Dismissed())
      .expectExact(DismissAbout);
    assert.equal(story.pending[0].command.args.returnTo, returnTo);
    story
      .resolve(DismissAbout, undefined)
      .send(AboutMessage.Dismissed())
      .send(AboutMessage.Closed())
      .emitted(AboutEvents.RequestedClose());
  }).pipe(Effect.scoped, Effect.runSync));

test("a fact is written as its kind reads, and each verbatim one has a copy of its own", () => {
  const installed = "2026-12-16T19:11:17-08:00";
  const row = { title: "", facts: null };
  drawn(
    [
      {
        ...row,
        key: "share",
        label: "link",
        copies: "http://leaf/?t=x",
        title: "Grants.",
      },
      {
        ...row,
        key: "claimant",
        label: "agent session",
        copies: "Agent session\nid: abc-123",
        facts: [
          { label: "ID", value: "abc-123", kind: "code" },
          { label: "Running", value: "true", kind: "boolean" },
          { label: "Dirty", value: "false", kind: "boolean" },
          { label: "Installed", value: installed, kind: "time" },
        ],
      },
    ],
    (s) => {
      /** @param {string} label @param {string} value */
      const copies = (label, value) =>
        s.expectMount(
          HtmlLocator.role("button", { name: `Copy ${label}` }),
          PresentCopy({
            value,
            success: `${label} copied`,
            error: `${label} not copied · select the text to copy`,
          }),
        );
      s.expectMount(Locator.tag("pre"), TitleWhereCut({}));
      copies("Link", "http://leaf/?t=x");
      copies("Agent session", "Agent session\nid: abc-123");
      copies("ID", "abc-123");
      s.expect(Locator.text("Grants.")).toExist();
      s.expect(Locator.text("Yes")).toExist();
      s.expect(Locator.text("No")).toExist();
      s.expect(HtmlLocator.role("button", { name: "Copy Running" })).toBeAbsent();
      const time = s.get(Locator.attr("datetime", installed));
      assert.equal(Locator.textOf(time), clockTime(installed));
      assert.equal(time.attrs.title, installed);
    },
  );
});
