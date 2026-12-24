/** Shared authored HTML fixtures reused across Playwright browser and journey specs. */
import { leafPage, type ServeFixture } from "./serve.ts";
import { postUserEvent } from "./actions.ts";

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

export async function serveQuestions(
  serve: ServeFixture,
  options?: Parameters<ServeFixture>[1],
) {
  const served = await serve(QUESTIONS_PAGE, options);
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "honored",
    verb: "choose",
    detail: { value: ["hon-tiers"] },
    answered: true,
  });
  return served;
}
