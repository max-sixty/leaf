import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { Html, Schema } from "/vendor/effect-ui.js";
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
import { StopPips } from "/runtime/records/walk-pips.js";
import { sceneTest } from "./effect-test.mjs";

const seat = (name, draw) =>
  Html.component({
    name,
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.div.children(draw(h)),
  });

// A seat draws each word in its speaker's face, and one that holds a single face, such
// as the field's native placeholder, takes the run's one voice or none.
test("words draw in their speakers' faces, and a run wears one voice only when all share it", () => {
  const run = [
    "Draw mode · ",
    agentSays("checking the roof"),
    leafSays(" · New question"),
  ];
  sceneTest(
    seat("VoiceSeat", (h) => voicedNodes(h, run)),
    {},
    (s) => {
      const box = s.get(Locator.tag("div"));
      assert.deepEqual(
        box.children.map((node) => [
          Locator.textOf(node),
          node.attrs?.["data-lf-voice"] ?? null,
        ]),
        [
          ["Draw mode · ", null],
          ["checking the roof", "agent"],
          [" · New question", "leaf"],
        ],
      );
    },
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
test("an age in a run draws as Leaf's ticking age and stays out of its one line", () => {
  const since = "2026-12-12T10:00:00.000Z";
  const run = [agentSays("On it"), ageSince(since)];
  sceneTest(
    seat("AgeSeat", (h) => voicedNodes(h, run)),
    {},
    (s) => {
      const age = s.get(Locator.tag("lf-age"));
      assert.equal(age.attrs.datetime, since);
      assert.equal(
        Locator.textOf(s.get(Locator.tag("div"))).startsWith("On it · "),
        true,
      );
    },
  );
  // A one-line reading, such as an accessible label, says the word alone.
  assert.equal(wordsText(run), "On it");
  // An age is said by no one, so it leaves a run's one voice as it was.
  assert.equal(voiceOf([agentSays("On it"), ageSince(since)]), "agent");
});

test("a walk's pips draw a mark per stop, named by the walk's words", () => {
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
  sceneTest(
    seat("PipSeat", (h) => StopPips(h, pips)),
    {},
    (s) => {
      const strip = s.get(Locator.className("lf-stops"));
      const stops = strip.children.filter((node) =>
        (node.attrs?.class ?? "").split(/\s+/).includes("lf-stop"),
      );
      assert.deepEqual(
        stops.map((stop) => stop.attrs["data-lf-stop"]),
        ["user", "thread", "draft"],
      );
      assert.deepEqual(
        stops.map((stop) => "data-lf-current" in stop.attrs),
        [false, true, false],
      );
      // News's one dot, green on a stop that waits on the user; the sheen's mark on work.
      assert.equal(
        Locator.get(stops[0], Locator.className("lf-unread-dot")).attrs["data-lf-turn"],
        "user",
      );
      assert.equal("data-lf-working" in stops[1].attrs, true);
      // A reader who can't see the pips hears the walk's words as their name.
      assert.equal(strip.attrs.role, "img");
      assert.equal(strip.attrs["aria-label"], "Thread 2 of 3");
    },
  );
});

test("inline key sequences draw as standard keycaps in panel status seats without breaking voice or plain text", () => {
  const run = [leafSays("No "), keyWords(["g", "z"]), leafSays(" shortcut")];
  sceneTest(
    seat("KeyVoiceSeat", (h) => statusNodes(h, run)),
    {},
    (s) => {
      const group = s.get(Locator.className("lf-binding-sequence"));
      assert.deepEqual(
        Locator.all(group, Locator.className("lf-key-badge")).map((cap) =>
          Locator.textOf(cap),
        ),
        ["g", "z"],
      );
    },
  );
  assert.equal(wordsText(run), "No g z shortcut");
  assert.equal(voiceOf(run), "leaf");
});
