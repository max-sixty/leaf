/** Shared authored HTML fixtures reused across Playwright browser and journey specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { leafPage, type ServeFixture } from "./serve.ts";
import { REPO_ROOT } from "./session.ts";

export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const liveSample = (
  id: string,
  attrs = "",
  content = "<p>Practice</p>",
): string =>
  `<lf-sample id="${id}"${attrs}><template id="${id}-source" data-sample>${content}</template></lf-sample>`;

export const solidSvg = (width: number, height: number, fill: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`;

export const mediaPath = (data: string | Uint8Array, ext = "svg"): string =>
  `/media/${crypto.createHash("sha256").update(data).digest("hex").slice(0, 16)}.${ext}`;

/** Widget markup and module pattern held back by tests probing pre-ready arrivals. */
export const HELD_WIDGET =
  '<section id="held-queue"><p>Queued.</p></section><lf-tally id="held-tally" for="held-queue"></lf-tally>';
export const HELD_WIDGET_MODULE = "**/widgets/lf-tally.js";

export const PANEL_PAGE = leafPage(
  "panel",
  `
<h1 id="t">Shipping offline editing</h1>
<p id="lede">The lede, which is the first thing anybody reads on the way in.</p>
<section id="s-how">
  <h2 id="h-how">How it works</h2>
  <p id="how-store">A queue holds every edit until the connection comes back.</p>
  <p id="how-cap">The store is capped at forty megabytes a workspace.</p>
  <lf-diff id="how-patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -1,2 +1,3 @@
 def ceiling(limit, approvals):
-    return limit
+    # the ceiling doubles per approval
+    return "over" if approvals > 12 else limit
</pre></lf-diff>
</section>
<section id="s-merge">
  <h2 id="h-merge">The merge rule</h2>
  <p id="merge-both">Two people editing one document offline is the case to answer.</p>
  ${Array.from(
    { length: 20 },
    (_, i) => `<p id='m${i}'>Filler ${i}. ${"Words. ".repeat(24)}</p>`,
  ).join("\n")}
</section>
`,
);

/** A heading, a paragraph and a figure: the three targets Select and Draw mode take. */
export const TARGETS_PAGE = leafPage(
  "targets",
  `
<h1 id="t">Targets</h1>
<p id="prose">A paragraph with enough words in it to select by dragging across, which
is what raises the button the key then presses.</p>
<figure id="fig"><svg viewBox="0 0 240 60" width="240" height="60" role="img"
aria-label="sample"><rect x="2" y="2" width="236" height="56" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample.</figcaption></figure>
`,
);

export const QUESTION_PAGE = leafPage(
  "question",
  `
<h1 id="h">Three jobs</h1>
<lf-group id="jobs-decision" label="Which jobs are worth starting?"><h2 id="jobs-decision-h">Which jobs are worth starting?</h2>
<lf-options id="jobs" multiple>
  <lf-option id="job-mounts" for="sec-mounts">Replace the <code>M8</code> mounts</lf-option>
  <lf-option id="job-heater" for="sec-heater"><small class="lf-tag ok">reversible</small>Heat the bird bath</lf-option>
  <lf-option id="job-camera">Neither — the camera first</lf-option>
</lf-options></lf-group>
<section id="sec-mounts"><h2>The mounts</h2><p id="mounts-p">Plastic, and one came
down in January.</p></section>
<section id="sec-heater"><h2>The bird bath</h2><p id="heater-p">Frozen eleven
mornings last winter.</p></section>
<lf-group id="bracket-decision" label="Which bracket should we use?"><h2 id="bracket-decision-h">Which bracket should we use?</h2>
<lf-options id="bracket">
  <lf-option id="br-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>
  <lf-option id="br-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<lf-group id="tools-decision" label="Which tools should we bring?"><h2 id="tools-decision-h">Which tools should we bring?</h2>
<lf-options id="tools" multiple>
  <lf-option id="tl-clamp" label="Bar clamp"><strong>Bar clamp</strong> Holds the rail while it sets.</lf-option>
  <lf-option id="tl-torque" label="Torque wrench"><strong>Torque wrench</strong> The mounts are rated.</lf-option>
</lf-options></lf-group>
`,
);

export const SETTLED_QUESTION_PAGE = QUESTION_PAGE.replace(
  '<lf-options id="jobs" multiple>',
  '<lf-options id="jobs" multiple settled>',
);

export const QUESTION_SHAPES_PAGE = leafPage(
  "asked",
  `
<h1 id="t">Asked</h1>
<lf-group id="cards-decision" label="Where should a session live?"><h2 id="cards-decision-h">Where should a session live?</h2>
<lf-options id="cards">
  <lf-option id="c-redis" label="Redis">  <strong>Redis</strong> <p>A store we already run, keyed by an opaque id.</p></lf-option>
  <lf-option id="c-pg" label="Postgres">  <strong>Postgres</strong> <p>One fewer moving part, at the cost of write load.</p></lf-option>
</lf-options></lf-group>
<lf-group id="rows-decision" label="Which jobs are worth starting?"><h2 id="rows-decision-h">Which jobs are worth starting?</h2>
<lf-options id="rows" multiple>
  <lf-option id="r-drill">A revocation drill</lf-option>
  <lf-option id="r-rotate">Key rotation for the fallback cookie</lf-option>
</lf-options></lf-group>
<section id="done-decision"><h2>How do parallel sessions merge?</h2>
<lf-options id="done" settled>
  <lf-option id="d-serial" label="A branch each" selected>  <strong>A branch each</strong> <p>Merged one at a time against current main.</p></lf-option>
  <lf-option id="d-shared" label="One shared branch">  <strong>One shared branch</strong> <p>Cheapest to set up, and conflicts are the norm.</p></lf-option>
</lf-options></section>
`,
);

export const SETTLED_PAGE = leafPage(
  "settled",
  `
<h1 id="h">Session transport</h1>
<p id="lede">Decided last week; open the row for the alternatives.</p>
<section id="transport-decision"><h2>How should sessions travel?</h2>
<lf-options id="transport" settled>
  <lf-option id="opt-lax" label="Lax cookie" selected><strong>Lax cookie</strong> Host-only, set by the auth
  origin, nothing for a script to read.</lf-option>
  <lf-option id="opt-strict" label="Strict cookie"><strong>Strict cookie</strong> Tighter, but a session
  started from an emailed link arrives logged out.</lf-option>
  <lf-option id="opt-bearer" label="Bearer header"><strong>Bearer header</strong> Suits the mobile client;
  puts the id where every script can read it.</lf-option>
</lf-options></section>
`,
);

export const CHIP_PAGE = leafPage(
  "chips",
  `<h1 id="h">Short facts</h1>
<p id="intro">The store is <span class="lf-tag">experimental</span> for now.</p>
<lf-group id="picks-decision" label="Should we keep the store?"><h2 id="picks-decision-h">Should we keep the store?</h2>
<lf-options id="picks"><lf-option id="p-keep" label="Keep the store"><small class="lf-tag">reversible</small> <strong>Keep the store</strong></lf-option></lf-options></lf-group>
<dl class="lf-facts"><dt>Owner</dt><dd id="owner-fact"><span class="lf-tag">finch</span></dd></dl>`,
);

export const SUGGESTION_PAGE = leafPage(
  "suggestions",
  `
<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<p id="insert">Seed mix stays through the migration.
  <lf-suggestion id="sug-thistle">
    <lf-new>Switch the north feeder to thistle in autumn.</lf-new>
  </lf-suggestion></p>
<lf-board id="feeders">
  <lf-column id="col-todo" label="To do">
    <lf-card id="card-heater" label="Heated perch">      <strong>Heated perch</strong> <lf-suggestion id="sug-in-card">
        <lf-old>Wire the south feeder.</lf-old>
        <lf-new>Wire the south feeder to the porch circuit.</lf-new>
      </lf-suggestion></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

export const PROPOSED_PAGE = leafPage(
  "proposed",
  `<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones. <lf-suggestion id="sug-replace"><lf-old>Refill every feeder each morning.</lf-old><lf-new>Refill a feeder when its camera shows it half-empty.</lf-new></lf-suggestion></p>
<p id="insert">Seed mix stays through the migration. <lf-suggestion id="sug-insert"><lf-new>Switch the north feeder to thistle in autumn.</lf-new></lf-suggestion></p>
<p id="delete">The heater runs from the porch circuit. <lf-suggestion id="sug-delete"><lf-old>Check the thermostat every Sunday.</lf-old></lf-suggestion></p>`,
);

export const NESTED_PROPOSAL_PAGE = leafPage(
  "nested proposal",
  `
<h1 id="title">Workshop</h1>
<lf-suggestion id="nested-change">
  <lf-old><p>Keep the practice walk indoors.</p></lf-old>
  <lf-new>
    <p>Take the practice walk outside.</p>
    <lf-group id="route-ask" label="Which route should the walk follow?">
      <h4 id="route-ask-h">Which route should the walk follow?</h4>
      <lf-options id="route">
        <lf-option id="route-garden">Through the garden</lf-option>
        <lf-option id="route-river">Along the river</lf-option>
      </lf-options>
    </lf-group>
  </lf-new>
</lf-suggestion>
`,
);

export const QUESTIONS_PAGE = leafPage(
  "questions",
  `
<h1 id="h">What is still open</h1>
<lf-group id="live-question-decision" label="Where should sessions live?"><h2 id="live-question-decision-h">Where should sessions live?</h2>
<lf-options id="live-question">
  <lf-option id="lq-keep" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are.</lf-option>
  <lf-option id="lq-token" label="Signed tokens"><strong>Signed tokens</strong> No store at all.</lf-option>
</lf-options></lf-group>
<lf-suggestion id="sug-refill">
  <lf-old><p id="refill-was">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="refill-now">Refill a feeder when its camera says so.</p></lf-new>
</lf-suggestion>
<lf-test-tasks id="plan">
  <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
  <lf-test-task id="t-baffles" status="review" owner="finch"><strong>Fit squirrel baffles</strong>
    <lf-group id="t-baffles-decision" label="Are the baffles ready?"><h2 id="t-baffles-decision-h">Are the baffles ready?</h2>
      <lf-options id="t-baffles-review">
        <lf-option id="t-baffles-approve" label="Approve"><strong>Approve</strong></lf-option>
        <lf-option id="t-baffles-revise" label="Request changes"><strong>Request changes</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-bath" status="blocked"><strong>Heat the bird bath</strong>
    <lf-group id="t-bath-decision" label="How should the bath proceed?"><h2 id="t-bath-decision-h">How should the bath proceed?</h2>
      <lf-options id="t-bath-choice">
        <lf-option id="t-bath-wait" label="Wait for the transformer"><strong>Wait for the transformer</strong></lf-option>
        <lf-option id="t-bath-skip" label="Leave it unheated"><strong>Leave it unheated</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-camera" status="active"><strong>Mount the camera</strong></lf-test-task>
</lf-test-tasks>
<lf-group id="honored-decision" label="Which gate design?"><h2 id="honored-decision-h">Which gate design?</h2>
<lf-options id="honored">
  <lf-option id="hon-tiers" label="Two-tier gates"><strong>Two-tier gates</strong></lf-option>
  <lf-option id="hon-one" label="One gate"><strong>One gate</strong></lf-option>
</lf-options></lf-group>
<section id="retired-decision"><h2>Which cookie policy?</h2>
<lf-options id="retired" settled>
  <lf-option id="ret-lax" label="Lax cookie"><strong>Lax cookie</strong></lf-option>
</lf-options></section>
<ol id="rail">
  <li id="m-survey"><small>done</small> <strong>Survey the sites</strong></li>
  <li id="m-build"><small>active</small> <strong>Build the feeders</strong></li>
  <li id="m-install"><small>blocked</small> <strong>Install and watch</strong></li>
</ol>
<lf-sample id="spec" label="a decision">
  <lf-options id="spec-opts">
    <lf-option id="spec-paper" label="Paper maps"><strong>Paper maps</strong></lf-option>
  </lf-options>
</lf-sample>
`,
);

export const SENTENCE =
  "The version stamp never lands, so migration 0041 replays on every deploy.";
export const DRAFT_TEXT = "Run the migration before deploying.\nIt is online.";
export const DRAFT_EDITED =
  "Run the migration before deploying. It takes about a minute.";
export const JOURNEY_CARD =
  '<lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>';

const journeyPage = (before: string, after: string) =>
  leafPage(
    "journey",
    `<h1 id="t">Journey</h1>${before}<lf-board id="board"><lf-column id="col-todo" label="Todo">${JOURNEY_CARD}</lf-column>` +
      `<lf-column id="col-done" label="Done"></lf-column></lf-board>` +
      `<lf-draft id="draft-ops"><pre>${DRAFT_TEXT}</pre></lf-draft><h2 id="notes">Notes</h2>${after}`,
  );

const JOURNEY_PASSAGE = `<p id="intro">${SENTENCE}</p>`;
export const JOURNEY_V1 = journeyPage(JOURNEY_PASSAGE, "<p id='p-filler'>Filler.</p>");
export const JOURNEY_V2 = journeyPage("<p id='p-filler'>Filler.</p>", JOURNEY_PASSAGE);

export function regionsSideBySide(regions: string, columns = "1fr 1fr"): string {
  return `<style>
#${regions} { display: grid; grid-template-columns: ${columns}; }
@media (width < 720px) { #${regions} { grid-template-columns: 1fr; } }
</style>`;
}

export const NOTED_PAGE = leafPage(
  "noted",
  `<h1 id="t">Noted</h1>
<p id="p1">The first passage under discussion, with words enough for two separate remarks to land in it.</p>
<p id="p2">A short second passage.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img" aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none" stroke="currentColor"></rect></svg><figcaption>A figure, for element anchors.</figcaption></figure>`,
);

export const FOLDING_PAGE = leafPage(
  "a folded pin",
  '<h1 id="t">Notes</h1>' +
    // Justified to 308px, every line but the last ends 324px into a 390px window, which
    // leaves room right of the column for one 44px control but not for a pair.
    '<p id="p" style="width: 308px; text-align: justify">The survey covered the north ' +
    "field, the south field and the orchard, and found the same two dead zones in " +
    "each of them over the three weeks it ran. The status column is the " +
    // Links, whose words take a finger's taps, so the change keeps its pin under one.
    '<lf-suggestion id="s"><lf-old><a href="#t" tabindex="-1">release\'s only visual change</a></lf-old>' +
    '<lf-new><a href="#t" tabindex="-1">only change anyone will notice in the run list</a></lf-new></lf-suggestion>' +
    ", and the rest of the release is internal work that nobody should see at all, " +
    "so the notes say nothing about it beyond the one line in the changelog that " +
    "links the pull request for anyone who wants to read the diff.</p>",
);

export const TASKS_PAGE = leafPage(
  "tasks",
  `
<h1 id="h">The feeders</h1>
<lf-test-tasks id="plan">
  <lf-test-task id="t-feeders" status="active" owner="wren"><strong>Rebuild the feeders</strong>
    <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
    <lf-test-task id="t-parser" status="active"><strong>Fit squirrel baffles</strong></lf-test-task>
  </lf-test-task>
</lf-test-tasks>
`,
);

export async function serveQuestions(
  serve: ServeFixture,
  options?: Parameters<ServeFixture>[1],
) {
  const served = await serve(QUESTIONS_PAGE, options);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "honored",
    verb: "choose",
    detail: { value: ["hon-tiers"] },
  });
  return served;
}

export const UNDO_PAGE = leafPage(
  "undo",
  `
<h1 id="h">Undo</h1>
<lf-draft id="note-cli"><pre>
First line of the note.

Second paragraph of the note.
</pre></lf-draft>
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
`,
);

/** Structural diagram families whose authored ids reach drawn boxes, plus an XY chart. */
export const TYPED_PARTS_PAGE = leafPage(
  "typed diagram parts",
  `<h1 id="t">One runner</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; Queued
  Queued --&gt; Working
  state Working {
    Fetch --&gt; Build
  }
  Working --&gt; Done
</pre></lf-diagram>
<lf-diagram id="shape"><pre>
erDiagram
  RUNNER {
    string id PK
    string name
  }
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="path"><pre>
graph LR
  A["Bold and plain"] --&gt; B[after]
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  participant User
  participant Server
  User-&gt;&gt;Server: Request
</pre></lf-diagram>
<lf-diagram id="model"><pre>
classDiagram
  class Job {
    +run()
  }
  class Runner
  Runner --&gt; Job
</pre></lf-diagram>
<lf-diagram id="trend"><pre>
xychart-beta
  title "Checks"
  x-axis [One, Two, Three]
  y-axis "Complete" 0 --&gt; 12
  line [4, 9, 12]
</pre></lf-diagram>`,
);

/** Rewrite, insert, and delete suggestions beside one open choice group. */
export const CHANGE_SHAPES_PAGE = leafPage(
  "retry policy",
  `<h1 id="title">Retry policy</h1>
<lf-suggestion id="sug-rewrite"><lf-old><p id="p-job">The worker retries a failed job three times.</p></lf-old><lf-new><p>The worker retries a failed job, then parks it.</p></lf-new></lf-suggestion>
<lf-suggestion id="sug-insert"><lf-new><p>Parked jobs are listed on the run page.</p></lf-new></lf-suggestion>
<lf-suggestion id="sug-delete"><lf-old><p id="p-logs">Retries are logged at debug level.</p></lf-old></lf-suggestion>
<lf-group id="shapes-decision" label="How long should a parked job wait?"><h2 id="shapes-decision-h">How long should a parked job wait?</h2>
<lf-options id="shapes-q"><lf-option id="wait-day" label="A day"><strong>A day</strong></lf-option><lf-option id="wait-week" label="A week"><strong>A week</strong></lf-option></lf-options></lf-group>`,
);

export const BOARD_PAGE = leafPage(
  "board",
  `
<h1 id="h">Sprint</h1>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong></lf-card>
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

/** An agent's reply holding a live question beside a quoted one. */
export const SAMPLE_TEXT =
  "Two shapes for the same question — first the one I'd ship, then, for the " +
  "record, the framing it replaces:";

export const SAMPLE_MARKUP = `<lf-group id="rp-live-decision" label="How should the schema migrate?">
<h3 id="rp-live-decision-h">How should the schema migrate?</h3>
<lf-options id="rp-live">
  <lf-option id="rp-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="rp-stage" label="Migrate in stages" ><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-sample id="rp-spec" label="the April thread">
  <lf-options id="rp-quoted">
    <lf-option id="rp-memory" label="App memory"><strong>App memory</strong> Nothing to build.</lf-option>
    <lf-option id="rp-sticky" label="Sticky sessions"><strong>Sticky sessions</strong> Until an instance recycles.</lf-option>
  </lf-options>
</lf-sample>
`;

const RELEASE_SHOTS = {
  before: solidSvg(900, 500, "#d2dceb"),
  after: solidSvg(900, 500, "#ebd7cd"),
} as const;

/** `examples/release-notes.html`, served with `RELEASE_NOTES_FILES` as its captures. */
export const RELEASE_NOTES_HTML = fs
  .readFileSync(path.join(REPO_ROOT, "examples", "release-notes.html"), "utf8")
  .replace("/media/051bee487bfb5d13.1800x746.png", mediaPath(RELEASE_SHOTS.before))
  .replace("/media/a99a1b63048502d0.1800x746.png", mediaPath(RELEASE_SHOTS.after));
export const RELEASE_NOTES_FILES: Readonly<Record<string, string>> = {
  [mediaPath(RELEASE_SHOTS.before)]: RELEASE_SHOTS.before,
  [mediaPath(RELEASE_SHOTS.after)]: RELEASE_SHOTS.after,
};
