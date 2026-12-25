import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { mountChrome } from "./chrome-root.mjs";
import {
  ageSince,
  agentSays,
  keyWords,
  leafSays,
  voiceOf,
  voicedNodes,
  wordsText,
} from "/runtime/base/voice.js";
import { statusNodes } from "/runtime/panel/panel-helpers.js";
import { StopPips } from "/runtime/records/walk-position.js";

// A seat draws each word in its speaker's face, and one that holds a single face, such
// as the field's native placeholder, takes the run's one voice or none.
test("words draw in their speakers' faces, and a run wears one voice only when all share it", async (t) => {
  const run = [
    "Draw mode · ",
    agentSays("checking the roof"),
    leafSays(" · New question"),
  ];
  const Seat = Html.component({
    name: "VoiceSeat",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(voicedNodes(h, run)),
  });
  const host = document.createElement("div");
  const root = mountChrome(Seat, host, Atom.make({}));
  t.after(() => root.close());
  const box = host.firstElementChild;
  assert.ok(box);
  assert.deepEqual(
    [...box.childNodes]
      .filter((node) => node.nodeType !== Node.COMMENT_NODE)
      .map((node) => [
        node.textContent,
        /** @type {any} */ (node).dataset?.lfVoice ?? null,
      ]),
    [
      ["Draw mode · ", null],
      ["checking the roof", "agent"],
      [" · New question", "leaf"],
    ],
  );
  assert.equal(wordsText(run), "Draw mode · checking the roof · New question");
  assert.equal(voiceOf(run), null);
  assert.equal(voiceOf([leafSays("Stopped"), leafSays(" 3m ago")]), "leaf");
  assert.equal(voiceOf(agentSays("On it")), "agent");
  // The interface's own words are said by no one, and empty words don't count.
  assert.equal(voiceOf("Reply"), null);
  assert.equal(voiceOf(["", leafSays("Delivered")]), "leaf");
});

// An On it carries the age of the agent's last word on its item, which a seat draws as
// Leaf's ticking age (`lf-age`) and a reading as one line leaves out.
test("an age in a run draws as Leaf's ticking age and stays out of its one line", async (t) => {
  const since = "2026-12-12T10:00:00.000Z";
  const run = [agentSays("On it"), ageSince(since)];
  const Seat = Html.component({
    name: "AgeSeat",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(voicedNodes(h, run)),
  });
  const host = document.createElement("div");
  const root = mountChrome(Seat, host, Atom.make({}));
  t.after(() => root.close());
  const age = host.querySelector("lf-age");
  assert.ok(age);
  assert.equal(age.getAttribute("datetime"), since);
  assert.equal(host.firstElementChild?.textContent?.startsWith("On it · "), true);
  // A one-line reading, such as an accessible label, says the word alone.
  assert.equal(wordsText(run), "On it");
  // An age is said by no one, so it leaves a run's one voice as it was.
  assert.equal(voiceOf([agentSays("On it"), ageSince(since)]), "agent");
});

test("a walk's pips draw a mark per stop, named by the walk's words", async (t) => {
  const pips = {
    walk: "thread",
    stops: [
      { mark: "user", unread: true, working: false },
      { mark: "thread", unread: false, working: true },
      { mark: "draft", unread: false, working: false },
    ],
    at: 1,
    label: "Thread 2 of 3",
  };
  const Seat = Html.component({
    name: "PipSeat",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(StopPips(h, pips)),
  });
  const host = document.createElement("div");
  const root = mountChrome(Seat, host, Atom.make({}));
  t.after(() => root.close());
  const stops = [...host.querySelectorAll(".lf-stops > .lf-stop")];
  assert.deepEqual(
    stops.map((stop) => stop.dataset.lfStop),
    ["user", "thread", "draft"],
  );
  assert.deepEqual(
    stops.map((stop) => stop.hasAttribute("data-lf-current")),
    [false, true, false],
  );
  // News's one dot, green on a stop that waits on the user; the sheen's mark on work.
  assert.equal(stops[0].querySelector(".lf-unread-dot")?.dataset.lfTurn, "user");
  assert.equal(stops[1].hasAttribute("data-lf-working"), true);
  // A reader who can't see the pips hears the walk's words as their name.
  const strip = host.querySelector(".lf-stops");
  assert.equal(strip?.getAttribute("role"), "img");
  assert.equal(strip?.getAttribute("aria-label"), "Thread 2 of 3");
});

test("inline key sequences draw as standard keycaps in panel status seats without breaking voice or plain text", async (t) => {
  const run = [leafSays("No "), keyWords(["g", "z"]), leafSays(" shortcut")];
  const Seat = Html.component({
    name: "KeyVoiceSeat",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(statusNodes(h, run)),
  });
  const host = document.createElement("div");
  const root = mountChrome(Seat, host, Atom.make({}));
  t.after(() => root.close());
  const group = host.querySelector(".lf-binding-sequence");
  assert.ok(group);
  assert.deepEqual(
    [...group.querySelectorAll("kbd.lf-key-badge")].map((cap) => cap.textContent),
    ["g", "z"],
  );
  assert.equal(wordsText(run), "No g z shortcut");
  assert.equal(voiceOf(run), "leaf");
});
