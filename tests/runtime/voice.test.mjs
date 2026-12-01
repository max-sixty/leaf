import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import {
  agentSays,
  leafSays,
  voiceOf,
  voicedNodes,
  wordsText,
} from "/runtime/base/voice.js";

// A seat draws each word in its speaker's face, and one that holds a single face, such
// as the field's native placeholder, takes the run's one voice or none.
test("words draw in their speakers' faces, and a run wears one voice only when all share it", async (t) => {
  const run = [
    "Draw mode · ",
    agentSays("checking the roof"),
    leafSays(" · New On Me"),
  ];
  const Seat = Html.component({
    name: "VoiceSeat",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(...voicedNodes(h, run)),
  });
  const host = document.createElement("div");
  const root = mountChrome(Seat, host);
  t.after(() => root.close());
  await root.draw({});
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
      [" · New On Me", "leaf"],
    ],
  );
  assert.equal(wordsText(run), "Draw mode · checking the roof · New On Me");
  assert.equal(voiceOf(run), null);
  assert.equal(voiceOf([leafSays("Stopped"), leafSays(" 3m ago")]), "leaf");
  assert.equal(voiceOf(agentSays("On it")), "agent");
  // The interface's own words are said by no one, and empty words don't count.
  assert.equal(voiceOf("Reply"), null);
  assert.equal(voiceOf(["", leafSays("Delivered")]), "leaf");
});
