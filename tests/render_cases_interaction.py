"""Shared interaction browser-integration cases and readings."""

import json
from datetime import datetime, timedelta
from typing import Any

from browser_sources import browser_source
from interact_support import add_test_widget, append_carried_log_record, append_command
from playwright.sync_api import expect
from render_harness import (
    ROOT,
    TOKEN,
    leaf_page,
)

from leaf_dev.example_data import authored_sources, named_source

# A page with an outline: three headings, and passages under each to hang threads on.
# LONG_PAGE has one heading and sixty paragraphs, which cannot tell an order that
# follows the page from one that follows the log — every thread on it is in the same run.
PANEL_PAGE = leaf_page(
    "panel",
    """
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
  """
    + "\n".join(
        f"<p id='m{i}'>Filler {i}. " + "Words. " * 24 + "</p>" for i in range(20)
    )
    + """
</section>
""",
)


def panel_comment(d, text, anchor=None, author="user", *, obligation=False):
    """One thread's opening message, written straight to the log. An agent's that
    waits on the user for an answer in words carries `obligation`."""
    event = {"kind": "comment", "author": author, "revision": 1, "text": text}
    if author == "agent":
        event["agent"] = "Claude"
    if anchor:
        event["anchor"] = anchor
    if obligation:
        event["obligation"] = True
    return append_carried_log_record(d, event)["id"]


def answered_comment(d, text, anchor):
    """A user's thread the agent has replied to, so an obligation it is about waits on the
    user again rather than on that reply (`obligations.anchors_with_agent`)."""
    root = panel_comment(d, text, anchor)
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "responds": root,
            "revision": 1,
            "text": "Noted.",
        },
    )
    return root


STACKED_OPTIONS_PAGE = leaf_page(
    "stacked options",
    """
<h1 id="h">Clip storage</h1>
<lf-group id="stacked-decision" label="Where should clips live?"><h2 id="stacked-decision-h">Where should clips live?</h2>
<lf-options id="stacked">
  <lf-option id="st-sd" label="SD card only"><small class="lf-tag">effort: low</small><small class="lf-tag danger">risk: high</small> <strong>SD card only</strong>
    <dl class="lf-facts"><dt>Keeps</dt><dd>nine days</dd><dt>Retrieval</dt><dd>a ladder</dd></dl>
    <p>Clips stay on the camera's card and overwrite oldest-first.</p>
  </lf-option>
  <lf-option id="st-pi" label="Pi in the shed" ><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Pi in the shed</strong>
    <dl class="lf-facts"><dt>Keeps</dt><dd>a season</dd><dt>Retrieval</dt><dd>the couch</dd></dl>
    <p>A nightly pull over the garden wifi; the link is the weak span.</p>
  </lf-option>
</lf-options></lf-group>
<lf-group id="terse-q" label="Which one?"><lf-options id="terse">
  <lf-option id="t-paper" label="Paper maps"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: high</small> <strong>Paper maps</strong>Nothing
  to charge.</lf-option>
  <lf-option id="t-gps" label="GPS"><small class="lf-tag">£240</small><small class="lf-tag">a week of battery</small><small class="lf-tag">resellable if the season ends early</small> <strong>GPS</strong>A week of
  battery.</lf-option>
</lf-options></lf-group>
<div id="pair" class="layout-tiles">
  <section id="cv-cedar" class="lf-panel"><strong>Cedar</strong>
    <dl class="lf-facts"><dt>Seal</dt><dd>never</dd></dl>
    <p>Weathers silver; no sealant, no schedule.</p></section>
  <section id="cv-pine" class="lf-panel"><strong>Pine</strong>
    <dl class="lf-facts"><dt>Seal</dt><dd>yearly</dd></dl>
    <p>Cheaper up front; seal it every autumn.</p></section>
</div>
<div id="terse-pair" class="layout-tiles">
  <section id="cv-oiled" class="lf-panel"><strong>Oiled</strong> Darker, and a spring job.</section>
  <section id="cv-bare" class="lf-panel"><strong>Bare</strong> Silver by June.</section>
</div>
<div id="spread" class="layout-tiles">
  <section id="cv-oak" class="lf-panel"><strong>Oak</strong> Heavy.</section>
  <section id="cv-ash" class="lf-panel"><strong>Ash</strong> Pale, and it moves in damp, so a board
    laid in March stands proud of the one beside it by June and the fixings work
    loose over the winter after that.</section>
  <section id="cv-elm" class="lf-panel"><strong>Elm</strong> Scarce.</section>
  <section id="cv-yew" class="lf-panel"><strong>Yew</strong> Slow.</section>
  <section id="cv-fir" class="lf-panel"><strong>Fir</strong> Cheap, and it rots at the ground.</section>
</div>
""",
)
# A heading-first obligation in every shape its choice group takes: cards, rows, and a settled
# collapse. The question belongs to the document region; the group only owns answers.
OBLIGATION_SHAPES_PAGE = leaf_page(
    "asked",
    """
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
""",
)
# The other form of a question, on one page beside the first: options that are bare
# labels, naming the blocks of the page they are about, and a group taking more than one.
# One label runs into inline markup and one row carries a chip, because both are things a
# row lays out beside its own apparatus and neither is anything a card would notice.
#
# Form and arity are independent, so the page carries both values of each: `multiple` is
# on a list (#jobs) and on a titled group (#tools), against single-pick cards
# (#bracket). Which is what makes a claim about arity testable on its own — #jobs against
# #bracket differs in two things at once, and a rule that was really the list form's
# would pass that pair either way.
OBLIGATION_PAGE = leaf_page(
    "obligation",
    """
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
""",
)


# The other place a question lives: a widget that seats the threads about it in an
# outlet of its own (`threadOutlets`), where the answer is words rather than a pick.
# `jobs` names the widget, so a comment anchored to `{section: "jobs"}` is the one
# coordinate the panel and the page share.
SEATED_OBLIGATION_PAGE = leaf_page(
    "seated question",
    """
<h1 id="h">Three jobs</h1>
<lf-test-plan id="hub" label="Before the frost">
  <lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong>
  The mounts came down in January, the bird bath froze eleven mornings, and the camera
  is still in its box.</lf-test-task>
</lf-test-plan>
""",
)
# The outlet a fixture widget (`lf-test-task`, `lf-verdict`) seats its threads in.
SEAT = ".lf-test-threads"


def open_seat_box(page, host):
    """Press the Comment control of the fixture widget `host` selects, and return its
    outlet and the comment box now standing in it."""
    seat = page.locator(f"{host} > {SEAT}")
    page.locator(f"{host} > .lf-test-comment").click()
    box = seat.locator(".lf-fab-input")
    expect(box).to_be_focused()
    return seat, box


NESTED_OBLIGATION_PAGE = leaf_page(
    "nested",
    """
<h1 id="h">Two jobs</h1>
<lf-group id="outer-decision" label="Which jobs should we start?"><h2 id="outer-decision-h">Which jobs should we start?</h2>
<lf-options id="outer" multiple>
  <lf-option id="out-drill" label="The revocation drill">    <strong>The revocation drill</strong> <p id="drill-p">Support wants it run at their own volume.</p>
    <lf-group id="inner-decision" label="When should the drill run?">
    <h3 id="inner-decision-h">When should the drill run?</h3>
    <lf-options id="inner">
      <lf-option id="in-now">This sprint</lf-option>
      <lf-option id="in-next">Next sprint</lf-option>
    </lf-options></lf-group>
  </lf-option>
  <lf-option id="out-keys" label="Key rotation">    <strong>Key rotation</strong> <p id="keys-p">Cheap, and overdue since the split.</p>
  </lf-option>
</lf-options></lf-group>
""",
)
# An option arguing its case with the evidence inside it, which is the whole reason the
# card is more than a label. Three things to work stand in one option, one per vocabulary
# the guard reads: a widget's own controls (the shot's transparent input over the frame
# and its state labels, so this is most of the card's area rather than a corner of it), a
# widget's own words (the draft's body, which is deliberately not chrome and so is reached
# only by being inside a widget the option contains), and an element HTML calls
# interactive that no widget put there (the disclosure). A page holding one of the three
# would leave the other two to a guard that had never been asked about them.
INLINE_CASE_PAGE = leaf_page(
    "inline case",
    """
<h1 id="h">The status column</h1>
<lf-group id="rollout-decision" label="Should we ship the column?"><h2 id="rollout-decision-h">Should we ship the column?</h2>
<lf-options id="rollout">
  <lf-option id="ro-column" label="Ship the column">    <strong>Ship the column</strong> <lf-shot id="ro-shot" alt="the run list, before and after the status column"
      before="/media/051bee487bfb5d13.png" after="/media/a99a1b63048502d0.png"></lf-shot>
    <details id="ro-numbers"><summary>What it costs</summary>
      <p id="ro-cost">One join, 40ms at the list's own volume.</p></details>
    <lf-draft id="ro-note"><pre>
Run status now shows on the run list itself.
</pre></lf-draft>
    <p id="ro-column-p">A failure reads off the list instead of costing a click.</p>
  </lf-option>
  <lf-option id="ro-leave" label="Leave it">    <strong>Leave it</strong> <p id="ro-leave-p">A failure stays one click away.</p>
  </lf-option>
</lf-options></lf-group>
""",
)
CHIP_PAGE = leaf_page(
    "chips",
    """
<h1 id="h">Short facts</h1>
<p id="intro">The store is <span class="lf-tag">experimental</span> for now.</p>
<lf-group id="picks-decision" label="Should we keep the store?"><h2 id="picks-decision-h">Should we keep the store?</h2>
<lf-options id="picks">
  <lf-option id="p-keep" label="Keep the store"><small class="lf-tag">reversible</small> <strong>Keep the store</strong></lf-option>
</lf-options></lf-group>
<dl class="lf-facts"><dt>Owner</dt><dd id="owner-fact"><span class="lf-tag">finch</span></dd></dl>
""",
)
SETTLED_OBLIGATION_PAGE = OBLIGATION_PAGE.replace(
    '<lf-options id="jobs" multiple>',
    '<lf-options id="jobs" multiple settled>',
)
# Where an exhibit's own boxes begin and end, which is what the marking beside them has
# to meet. A widget that generates no box hands its boxes to the flow — any wrapper a
# style leaves `display: contents` — so a child with no rect is walked through rather
# than skipped, and that is the case no selector in the theme can reach for itself. The runtime's own
# layer is not the exhibit: `.lf-ui` is chrome standing in the page's blocks, and a
# marking drawn around it would be marking the reading rather than the page.
EXHIBIT_EXTENT = """
(id) => {
  const el = document.getElementById(id);
  let top = Infinity, bottom = -Infinity;
  const walk = (n) => {
    for (const c of n.children) {
      if (c.classList.contains('lf-ui')) continue;
      const r = c.getBoundingClientRect();
      if (r.height) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
      else walk(c);
    }
  };
  walk(el);
  return {top, bottom};
}
"""

SAMPLE_EXAMPLES = [p for p in authored_sources() if "<lf-sample" in p.read_text()]
assert SAMPLE_EXAMPLES, (
    "no authored fixture holds a sample — the sweep below would drive the fixture "
    "page alone, and the rule it holds is one the corpus is the whole test of"
)
TABLE_REPLY = """The ceilings, unchanged:

| Plan | A minute | Burst | Counted against | Reference |
| --- | --- | --- | --- | --- |
| Free | 60 | 120 | the token | GW-LIMITS-FREE-2026 |
| Enterprise | 6,000 | 12,000 | the token, per environment | GW-LIMITS-ENTERPRISE-2026 |

Taken from https://example.com/gateway/limits/reference/by-plan/current/table
"""
# Two pending changes a line apart, and a third inside a widget that positions
# its own contents — the case where `left: 100%` resolves against the card rather
# than the column, and drops the controls back into the text, unless the row is
# the column's own child.
SUGGESTION_PAGE = leaf_page(
    "suggestions",
    """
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
""",
)
# All three shapes, because what says "nobody has decided this" differs in each and
# only one of them has a second half to lean on. A replace shows the pair, an insert
# shows a tint against the prose around it, and a pending deletion is a struck line
# with an empty margin beside it — which is also exactly what a deletion looks like
# once it has happened.
PROPOSED_PAGE = leaf_page(
    "proposed",
    """
<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-replace">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<p id="insert">Seed mix stays through the migration.
  <lf-suggestion id="sug-insert">
    <lf-new>Switch the north feeder to thistle in autumn.</lf-new>
  </lf-suggestion></p>
<p id="delete">The heater runs from the porch circuit.
  <lf-suggestion id="sug-delete">
    <lf-old>Check the thermostat every Sunday.</lf-old>
  </lf-suggestion></p>
""",
)
# A proposal inside an exhibition: the change is a phrase in one of the cases, so the
# variant holding it is as terse as the one beside it. A suggestion is also the one
# family a decision is taken back by rebuilding — no verb can state its authored value,
# so undo hands the widget a pristine clone of the version's markup, and everything the
# runtime had painted on it is on the node the clone replaced.
REBUILT_INLINE_PAGE = leaf_page(
    "stores",
    """
<h1 id="h">Session store</h1>
<div id="cmp-stores" class="layout-tiles">
  <section id="v-service" class="lf-panel"><lf-suggestion id="sug-store"><lf-old>Redis</lf-old><lf-new>Valkey</lf-new></lf-suggestion
    >, one hop from the app</section>
  <section id="v-cookie" class="lf-panel">A signed cookie, with nothing to run</section>
</div>
""",
)
SWAP_PAGE = leaf_page(
    "swap",
    """
<h1 id="h">Feeder notes</h1>
<p id="swapped">Plans changed.
  <lf-suggestion id="sug-swap">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>The cameras watch seed levels overnight instead.</lf-new>
  </lf-suggestion></p>
""",
)
COLLAPSED_PAGE = leaf_page(
    "collapsed",
    """
<h1 id="h">Winter</h1>
<p id="stocked">The feeders are stocked.
  <lf-suggestion id="sug-now">
    <lf-new>Thistle goes out in October.</lf-new>
  </lf-suggestion></p>
<details id="later"><summary id="sum">Deferred</summary>
<p id="deferred">Nest boxes wait for spring.
  <lf-suggestion id="sug-boxes">
    <lf-new>Order them in February.</lf-new>
  </lf-suggestion></p>
</details>
""",
)
SHORT_SUGGESTION = leaf_page(
    "short suggestion",
    """
<h1 id="t">Short</h1>
<section id="s">
<lf-suggestion id="sug">
  <lf-old><p id="was">Retry twice.</p></lf-old>
  <lf-new><p id="now">Retry three times.</p></lf-new>
</lf-suggestion>
<p id="after">The backoff is unchanged either way.</p>
</section>
""",
)
# Every animation the page starts, held at time zero so a test can read it rather than
# race it. What it catches is every `Element.animate` call: `motion()`'s folds and the
# board's FLIP, each started synchronously inside the gesture that causes it, and the
# floating panel's own motion. CSS animations run outside it and are never seen.
# Installed before anything runs, so the first frame is already held.
#
# `__lfHeld` is what is still held, which is what a test asks it: a count is "the gesture
# started one motion", an index is "the motion this gesture started", and a sweep over it
# steps or releases the frame the test is holding. A motion the test has already let go of
# — a fold it finished on the way to the gesture under test — answers none of those, and
# left in place it makes the count one too many, the index one place out, and a sweep
# rewind a finished motion into the middle of a move the page has made. So a motion drops out of the list when it finishes. Cancelling
# is the other way to end one, and it stays: `motion()` cancels its own last frame after
# the caller's cleanup, and a cancelled motion is the positive control for a gesture the
# page took back, which the board's refusal case reads out of this list by play state.
HOLD_MOTION = """
  window.__lfHeld = [];
  const inner = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const motion = inner.apply(this, args);
    // A scroll timeline owns its progress; assigning an absolute time to it throws.
    // The hold is for gesture animations on the document timeline that end. An endless
    // one has no last frame to step to or finish, as a glide's hold on scroll anchoring
    // has none (dom/scrolling.js, `holdBox`).
    if (
      motion.timeline !== document.timeline ||
      motion.effect?.getComputedTiming().endTime === Infinity
    )
      return motion;
    motion.pause();
    motion.currentTime = 0;
    window.__lfHeld.push(motion);
    motion.finished.then(
      () => {
        const at = window.__lfHeld.indexOf(motion);
        if (at >= 0) window.__lfHeld.splice(at, 1);
      },
      () => {},
    );
    return motion;
  };
"""
# The inline edge the comment box stands by (floating.js, `held`): its words widen it
# away from that edge, and the card Send opens keeps it.
HELD_EDGE = """() => document.querySelector("script[data-lf-entry]")
  .lfFloatingSelections()
  .find((selection) => selection.floating.matches(".lf-fab-bar")).edges.left"""
# Every shape the decision predicate has to tell apart, on one page: four things the page is
# waiting on the user for, one the user has answered (`serve_obligations` logs the pick,
# since markup alone answers nothing), and, beneath them, one of each way of not being one.
# The four are in document order, because that is the order the walk below must take them in.
OBLIGATIONS_PAGE = leaf_page(
    "obligations",
    """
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
""",
)
OBLIGATIONS_IN_ORDER = [
    "live-question-decision",
    "sug-refill",
    "t-baffles-decision",
    "t-bath-decision",
]
ALL_OBLIGATIONS_IN_ORDER = [*OBLIGATIONS_IN_ORDER, "honored-decision"]
# The user's pick that answers `honored-decision`.
HONORED_PICK = {
    "kind": "action",
    "author": "user",
    "revision": 1,
    "widget": "honored",
    "action": "choose",
    "detail": {"value": ["hon-tiers"]},
    "answered": True,
}


def serve_obligations(serve, **kwargs):
    """Serve OBLIGATIONS_PAGE with the user's answer to `honored-decision` in its log."""
    url = serve(OBLIGATIONS_PAGE, **kwargs)
    append_command(serve.page_dir, HONORED_PICK)
    return url


OBLIGATION_WITH_CONTEXT_PAGE = leaf_page(
    "ask with context",
    f"""
<h1 id="h">A decision with context</h1>
{"".join(f"<p id='lead-{i}'>Earlier finding {i}. " + "Background. " * 18 + "</p>" for i in range(8))}
<lf-group id="storage-decision" label="What should a full store do?">
  <h2 id="storage-heading">What should a full store do?</h2>
  <p id="storage-context-1">The beta never reached the cap, so this is the first
  user's experience of it. The observed reopen rate favors eviction.</p>
  <p id="storage-context-2">The options are useful only after that premise is in view;
  arriving straight at them starts in the middle of the question.</p>
  <lf-options id="storage-options">
    <lf-option id="storage-evict" label="Drop the oldest documents">    <strong>Drop the oldest documents</strong> Editing continues and the server keeps the work.
    <em>My take: use this limit.</em></lf-option>
    <lf-option id="storage-stop" label="Pause offline editing">    <strong>Pause offline editing</strong> Nothing leaves, but the editor becomes read-only.</lf-option>
  </lf-options>
</lf-group>
{"".join(f"<p id='tail-{i}'>Later finding {i}. " + "Background. " * 18 + "</p>" for i in range(8))}
""",
)


# An obligation that declares no group of its own: the change is a phrase inside a sentence,
# and what explains it is that sentence, the block holding it. One obligation, so the
# walk stays on it and a second press can be asked what it does to a page the user has
# already adjusted.
SUGGESTION_IN_CONTEXT_PAGE = leaf_page(
    "suggestion with context",
    f"""
<h1 id="sc-h">What changed</h1>
{"".join(f"<p id='sc-lead-{i}'>Earlier note {i}. " + "Background. " * 18 + "</p>" for i in range(8))}
<section id="sc-api">
  <h2 id="sc-api-heading">API</h2>
  <p id="sc-api-why">The v1 header is deprecated rather than gone, and this note has to
  say which. Clients that still send it get the same answers for another two releases,
  and the gateway logs each request that carries it, so the teams behind those clients
  hear about it from their own dashboards before the header stops working.
  <lf-suggestion id="sc-sug"
    ><lf-old>The Sunset header does the announcing.</lf-old
    ><lf-new>The Sunset header announces it, and the guide carries the detail.</lf-new
  ></lf-suggestion></p>
</section>
{"".join(f"<p id='sc-tail-{i}'>Later note {i}. " + "Background. " * 18 + "</p>" for i in range(8))}
""",
)


# An obligation inside a scroller of its own, below that scroller's own band, in a group
# that holds the scroller. The arrival places the group, and the box that moves for a
# region is whichever one scrolls it — for the group out on the page, never this card's. So
# the obligation has to be brought into its card by the reveal that runs first, or the
# ring lands on a group whose answer the card hides.
OBLIGATION_IN_A_CARD_PAGE = leaf_page(
    "ask in a card",
    f"""
<h1 id="ac-h">Bracket order</h1>
{"".join(f"<p id='ac-lead-{i}'>Earlier note {i}. " + "Background. " * 14 + "</p>" for i in range(3))}
<lf-group id="ac-section" label="Which feeder goes up first?">
  <h2 id="ac-heading">Which feeder goes up first?</h2>
  <div id="ac-card" style="overflow: auto; max-height: 240px; border: 1px solid">
    <div id="ac-spacer" style="height: 400px"></div>
    <lf-options id="ac-pick">
      <lf-option id="ac-north" label="North"><strong>North</strong></lf-option>
      <lf-option id="ac-south" label="South"><strong>South</strong></lf-option>
    </lf-options>
  </div>
</lf-group>
{"".join(f"<p id='ac-tail-{i}'>Later note {i}. " + "Background. " * 14 + "</p>" for i in range(6))}
""",
)
# The decision at the current location. One decision wears the mark, on however many boxes it
# shows through — every shipped widget draws one, and a wrapper a page styles boxless
# hangs it on the boxes its contents make — so what says the walk is in one place is
# the outermost page element wearing it, never the count of elements that do. Scoped to
# main because the On panel's row mirrors the same fact in the chrome.
CURRENT_OBLIGATION = (
    "main [data-lf-obligation]:not([data-lf-obligation] [data-lf-obligation])"
)
# The shipped board measures its grip from a live box. Author it into the page and
# send it in a reply with the same words, so the two readings can be compared.
ROOM_WIDGETS = """<lf-board id="{id}-b">
  <lf-column id="{id}-todo" label="To do">
    <lf-card id="{id}-brackets" label="Steel brackets"><strong>Steel brackets</strong> For the north pair.</lf-card>
  </lf-column>
  <lf-column id="{id}-done" label="Done">
    <lf-card id="{id}-mounts" label="South mounts"><strong>South mounts</strong></lf-card>
  </lf-column>
</lf-board>"""

# Which element holds each room, and the custom property the theme spends it through.
ROOMS = [("-b", "--lf-grip-room")]

# What the theme is given, asked of the element that states it.
ROOM_HELD = """([id, prop]) => {
  const el = document.getElementById(id);
  return el && getComputedStyle(el).getPropertyValue(prop).trim();
}"""

MESSAGE_ROOM_PAGE = leaf_page(
    "message-room",
    """
<h1 id="mr-h">Bracket order</h1>
"""
    + ROOM_WIDGETS.format(id="mr-page"),
)


# What each item of the panel's On view says, as On Me's card or On <agent>'s line: its
# obligation's id, the list it stands in ("you", "agent" or "done"), its title, its
# prompt where its card is open, and what it says of its ending (such as "Answered: …"),
# each null where the item has none, and its box.
ON_ITEM_SAYS = """() => [...document.querySelectorAll(
    '.lf-fp-view[data-lf-route="queue"] .lf-fp-on-item')].map((c) => ({
  id: c.dataset.lfKey,
  list: c.dataset.lfList,
  title: c.querySelector('.lf-fp-on-title, .lf-fp-on-line .lf-fp-label')?.textContent
    ?? null,
  prompt: c.querySelector('.lf-fp-prompt')?.textContent ?? null,
  said: (c.querySelector('.lf-fp-said')
    ?? c.querySelector('.lf-fp-on-says > .lf-fp-value'))?.textContent ?? null,
  w: Math.round(c.getBoundingClientRect().width),
  h: Math.round(c.getBoundingClientRect().height),
}))"""
CHANGE_SHAPES_PAGE = leaf_page(
    "retry policy",
    """
<h1 id="title">Retry policy</h1>
<lf-suggestion id="sug-rewrite">
  <lf-old><p id="p-job">The worker retries a failed job three times.</p></lf-old>
  <lf-new><p>The worker retries a failed job, then parks it.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="sug-insert">
  <lf-new><p>Parked jobs are listed on the run page.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="sug-delete">
  <lf-old><p id="p-logs">Retries are logged at debug level.</p></lf-old>
</lf-suggestion>
<lf-group id="shapes-decision" label="How long should a parked job wait?"><h2 id="shapes-decision-h">How long should a parked job wait?</h2>
<lf-options id="shapes-q">
  <lf-option id="wait-day" label="A day"><strong>A day</strong></lf-option>
  <lf-option id="wait-week" label="A week"><strong>A week</strong></lf-option>
</lf-options></lf-group>
""",
)
# A group that takes a pick and a paragraph beside it, so the diff below has one real
# change to find while the generated add-option cell remains runtime chrome.
THREAD_DIFF_PAGE = leaf_page(
    "thread-diff",
    """
<h1 id="cd-h">Bracket order</h1>
<p id="cd-lede">The south pair is up and drawing traffic.</p>
<lf-test-plan id="cd-command" label="Bracket extras">
  <lf-test-task id="cd-q" status="active" talk>
    <strong>Which extras go in?</strong>
    <p>Choose between a seed tray and a second pole.</p>
  </lf-test-task>
</lf-test-plan>
""",
)
LIVE_READING = (
    "The user is halfway through this account of the cutover and its evidence."
)


def executable_revision(source: str, mark: str) -> str:
    """The same page carrying an inline module body no other revision has.

    A revision states what it is as running code, and inline module bodies are part of
    that statement, so a page that changes one can only be followed into a fresh
    document. Nothing else in these fixtures is executable — prose, styling, root
    attributes, and head metadata are not — which is why a case about the reload path
    has to say so rather than relying on any edit reloading.
    """
    return source.replace(
        "</head>",
        f'<script type="module">window.__leafRevisionMark = "{mark}";</script></head>',
    )


LIVE_V1 = leaf_page(
    "Live first",
    """
<h1 id="live-title">Live first</h1>
{lead}
<p id="live-reading">{reading}</p>
{tail}
""",
    head='<meta name="description" content="first">',
).format(
    lead="\n".join(
        f'<p id="live-lead-{i}">Lead {i}. ' + "Context. " * 18 + "</p>"
        for i in range(18)
    ),
    reading=LIVE_READING,
    tail="\n".join(
        f'<p id="live-tail-{i}">Tail {i}. ' + "Context. " * 18 + "</p>"
        for i in range(18)
    ),
)
LIVE_V2 = (
    LIVE_V1.replace("<title>Live first</title>", "<title>Live second</title>")
    .replace(
        'name="description" content="first"', 'name="description" content="second"'
    )
    .replace('<html lang="en">', '<html lang="fr" data-live-root="second">')
    .replace(
        "<body>",
        '<body class="live-second" data-live-body="second" style="--live-body: 2">',
    )
    .replace(
        '<h1 id="live-title">Live first</h1>',
        '<h1 id="live-title">Live second</h1>'
        + "\n".join(
            f'<p id="live-new-{i}">New finding {i}. ' + "Fresh context. " * 18 + "</p>"
            for i in range(5)
        ),
    )
    .replace(
        "</head>",
        "<style>#live-reading { --live-cut: 2; }</style>\n</head>",
    )
)
LIVE_V3 = (
    LIVE_V2.replace("<title>Live second</title>", "<title>Live third</title>")
    .replace(
        'name="description" content="second"', 'name="description" content="third"'
    )
    .replace('<html lang="fr" data-live-root="second">', '<html lang="en">')
    .replace(
        '<body class="live-second" data-live-body="second" style="--live-body: 2">',
        "<body>",
    )
    .replace(
        '<h1 id="live-title">Live second</h1>', '<h1 id="live-title">Live third</h1>'
    )
    .replace("<style>#live-reading { --live-cut: 2; }</style>\n", "")
)


def live_url(version_url):
    """The stable handover address for a served fixture's authenticated origin."""
    return version_url.split("/versions/", 1)[0] + f"/?t={TOKEN}"


# A live page a user is mid-press on when the next revision lands: hyperlinks for the
# generated target map, and a decision whose pick marks take digits.
# The second revision adds a paragraph above everything and takes the middle link away,
# so a restored place has moved and a target has gone; the third adds another.
#
# The first two links are set a clause apart rather than side by side. Generated chips
# still have to remain distinct where their source boxes are close: every visible target
# belongs in the map while the page is moving under a press.
LIVE_KEYS_V1 = leaf_page(
    "Live keys first",
    """
<h1 id="lk-title">Live keys</h1>
<p id="lk-lead">See <a id="lk-link-one" href="#lk-title">the title</a> and the sentence that carries it, <a id="lk-link-two" href="#lk-lead">this lead</a>, and the decision below it.</p>
<lf-group id="lk-decision" label="Which one?"><h2 id="lk-decision-h">Which one?</h2>
<lf-options id="lk-options">
  <lf-option id="lk-one">One</lf-option>
  <lf-option id="lk-two">Two</lf-option>
</lf-options></lf-group>
<p id="lk-para">A closing paragraph with <a id="lk-link-three" href="#lk-para">a link to itself</a>.</p>
""",
)
LIVE_KEYS_V2 = (
    LIVE_KEYS_V1.replace(
        "<title>Live keys first</title>", "<title>Live keys second</title>"
    )
    .replace(
        '<h1 id="lk-title">Live keys</h1>',
        '<p id="lk-new">A finding the second revision put above everything else.</p>\n'
        '<h1 id="lk-title">Live keys</h1>',
    )
    .replace(', <a id="lk-link-two" href="#lk-lead">this lead</a>,', ",")
)
LIVE_KEYS_V3 = LIVE_KEYS_V2.replace(
    "<title>Live keys second</title>", "<title>Live keys third</title>"
).replace(
    '<p id="lk-new">',
    '<p id="lk-newer">A finding the third revision put above that.</p>\n<p id="lk-new">',
)

# The decision as the same live page states it, so a revision below can be written by
# taking it out or putting other words in its place; its opening tag holds the label
# that asks it.
LIVE_KEYS_ASKS = '<lf-group id="lk-decision" label="Which one?"><h2 id="lk-decision-h">Which one?</h2>'
LIVE_KEYS_DECISION = f"""{LIVE_KEYS_ASKS}
<lf-options id="lk-options">
  <lf-option id="lk-one">One</lf-option>
  <lf-option id="lk-two">Two</lf-option>
</lf-options></lf-group>"""

# A revision that restates the question the user is answering, which is the revision
# they most need to stay with. The obligation keeps its id and its options keep theirs, but every
# element in it is rewritten, so nothing inside it is the node the user was holding.
LIVE_KEYS_OBLIGATION_REWRITTEN = LIVE_KEYS_V1.replace(
    "<title>Live keys first</title>", "<title>Live keys rewritten</title>"
).replace(
    LIVE_KEYS_DECISION,
    LIVE_KEYS_DECISION.replace(
        LIVE_KEYS_ASKS, LIVE_KEYS_ASKS.replace("?", ", now the costs are in?")
    ).replace(
        '<lf-option id="lk-two">Two</lf-option>',
        '<lf-option id="lk-two">Two</lf-option>\n'
        '  <lf-option id="lk-three">Three</lf-option>',
    ),
)

# The apparatus a user works a question with, all of it named, and all of it inside the
# widget a revision replaces whole: a field to write in, a box to open, and a box to scroll.
LIVE_KEYS_APPARATUS = LIVE_KEYS_V1.replace(
    LIVE_KEYS_ASKS,
    LIVE_KEYS_ASKS
    + """
<p><label for="lk-note">In a word</label> <input id="lk-note" name="lk-note" type="text"></p>
<details id="lk-why"><summary>Why this is being asked</summary><p>Because the costs landed.</p></details>
<div id="lk-evidence" style="height: 3rem; overflow-y: auto"><p>One line.</p><p>Another line.</p><p>A third line.</p><p>A fourth line.</p><p>A fifth line.</p></div>""",
)
# The same page a revision later, restating the question so the whole widget is replaced
# and every named thing in it arrives as a new node.
LIVE_KEYS_APPARATUS_REWRITTEN = LIVE_KEYS_APPARATUS.replace(
    "<title>Live keys first</title>", "<title>Live keys rewritten</title>"
).replace(LIVE_KEYS_ASKS, LIVE_KEYS_ASKS.replace("?", ", now the costs are in?"))

# And a revision that withdraws the question, which is the one with nowhere to put the
# user back.
LIVE_KEYS_OBLIGATION_WITHDRAWN = LIVE_KEYS_V1.replace(
    "<title>Live keys first</title>", "<title>Live keys without it</title>"
).replace(LIVE_KEYS_DECISION, '<p id="lk-settled">That one is settled.</p>')


# A section that generates no box of its own, holding blocks that carry no id. The
# reading position's landmark is whichever id stands nearest the block the user was
# on, so the wrapper is it — which is what a suggestion around whole sections is, and
# what any layer's wrapper may be.
BOXLESS_SECTION_PAGE = leaf_page(
    "boxless section",
    """
<h1 id="t">Boxless</h1>
{lead}
<div id="wrap" style="display: contents">
{held}
</div>
{tail}
""",
).format(
    lead="\n".join(
        f"<p id='lead{i}'>Lead {i}. " + "Filler. " * 20 + "</p>" for i in range(30)
    ),
    held="\n".join(
        f"<p>Held paragraph {i}, standing under a wrapper with no box of its own. "
        + "More words. " * 12
        + "</p>"
        for i in range(6)
    ),
    tail="\n".join(
        f"<p id='tail{i}'>Tail {i}. " + "Filler. " * 20 + "</p>" for i in range(30)
    ),
)
# The same page with the held blocks' opening word changed, so the quote landmark cannot
# re-resolve and the restore falls to the section — the only branch that reads the
# wrapper's own box. The word is the same length, so the two versions lay out
# identically and whatever moves is the restore's doing.
KEPT_SECTION_PAGE = BOXLESS_SECTION_PAGE.replace("Held paragraph", "Kept paragraph")
# Where the wrapper's words are, which is the reading its own rect cannot give.
WRAP_TOP = """() => { const r = document.createRange();
  r.selectNodeContents(document.getElementById('wrap'));
  return Math.round(r.getBoundingClientRect().top); }"""
# The ring, read as a computed style: whether it is drawn, how thick, and in what
# colour. The band is the fact under test, so the three are taken together — a stroke
# that matched in width and not in colour would be two rings that look like one.
RING = """(el) => { const s = getComputedStyle(el);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor]; }"""
# The location ring round the decision `el` (readings/target-paint.js, `paintLocation`), which
# `el` draws as its own outline while it wears `data-lf-projected-location`, read as RING
# reads an outline: its band's style, width and colour, or "none" where `el` stands in
# no ring.
LOCATION_RING = """(el) => { if (!el.hasAttribute('data-lf-projected-location'))
      return ['none'];
    const s = getComputedStyle(el);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor]; }"""
# One parent over two leaves, so a status report has to move both the marker and
# the parent's computed done-fraction — the state a stylesheet cannot recount.
REPORT_PAGE = leaf_page(
    "reports",
    """
<h1 id="h">The feeders</h1>
<lf-test-tasks id="plan">
  <lf-test-task id="t-feeders" status="active" owner="wren"><strong>Rebuild the feeders</strong>
    <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
    <lf-test-task id="t-parser" status="active"><strong>Fit squirrel baffles</strong></lf-test-task>
  </lf-test-task>
</lf-test-tasks>
""",
)
COMMAND_HUB_EXAMPLE = named_source("command-hub")
COMMAND_HUB_PAGE = COMMAND_HUB_EXAMPLE.read_text()
# Two workers, one claiming work and one idle, because silence is only news against a
# claim: the elapsed line is about what a row said it was doing, not about the clock.
ROSTER_PAGE = leaf_page(
    "fleet",
    """
<h1 id="h">The aviary crew</h1>
<lf-test-roster id="crew">
  <lf-test-worker id="ag-wren" state="working">
    <strong>wren</strong> The feeders.</lf-test-worker>
  <lf-test-worker id="ag-finch" state="idle"><strong>finch</strong> Free.</lf-test-worker>
  <lf-test-worker id="ag-siskin" state="working"><strong>siskin</strong> Has never reported.</lf-test-worker>
</lf-test-roster>
""",
)


def stale_report(page_dir, widget, doing, hours, state="working"):
    """A report the log took `hours` ago. The grace this is written against is a
    quarter of an hour, so nothing that waits can reach it and nothing that sleeps
    should: the fact under test is what the row does with a timestamp, and the log
    is where a timestamp comes from."""
    return append_command(
        page_dir,
        {
            "kind": "report",
            "author": "agent",
            "agent": "wren",
            "widget": widget,
            "action": "state",
            "detail": {"value": state, "text": doing},
            "revision": 1,
            "ts": (datetime.now().astimezone() - timedelta(hours=hours)).isoformat(
                timespec="seconds"
            ),
        },
    )


def backdate_note(page_dir, version, hours):
    """Age the version's own publish note. The floor under a row's freshness is when
    the version asserting it landed, and a version minted seconds ago cannot exercise
    it — so the log, which is a plain file the writer owns, is rewritten rather than
    waited out."""
    path = page_dir / "events.jsonl"
    when = (datetime.now().astimezone() - timedelta(hours=hours)).isoformat(
        timespec="seconds"
    )
    out = []
    for line in path.read_text(encoding="utf-8").split("\n"):
        if line:
            event = json.loads(line)
            if event["kind"] == "note" and event["version"] == version:
                event["ts"] = when
            line = json.dumps(event, ensure_ascii=False)
        out.append(line)
    path.write_text("\n".join(out), encoding="utf-8")


# One instance for every verb the vocabulary declares an action or a report for, so a
# log holding one event apiece leaves the whole of it in force at once. `choose` and
# `answer` share one option-group unit but are distinct verbs, so both stand; two
# suggestions let both of `decide`'s outcomes stand. The floor below derives the list
# from the registry, so a newly declared verb fails here rather than passing
# unexercised.
IN_FORCE_PAGE = leaf_page(
    "state in force",
    """
<h1 id="ab-t">The v1 cutover</h1>
<lf-group id="ab-pick-decision" label="How should the schema migrate?"><h2 id="ab-pick-decision-h">How should the schema migrate?</h2>
<lf-options id="ab-pick">
  <lf-option id="ab-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="ab-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-group id="ab-scope-decision" label="Which callers should migrate?"><h2 id="ab-scope-decision-h">Which callers should migrate?</h2>
<lf-options id="ab-scope">
  <lf-option id="ab-all" label="Every caller"><strong>Every caller</strong> Nobody is left on v1.</lf-option>
  <lf-option id="ab-ten" label="The top ten"><strong>The top ten</strong> The rest follow in August.</lf-option>
</lf-options></lf-group>
<lf-board id="ab-work">
  <lf-column id="ab-doing" label="Doing"><lf-card id="ab-importer" label="Wire the importer"><strong>Wire the importer</strong></lf-card></lf-column>
  <lf-column id="ab-done" label="Done"><lf-card id="ab-notes" label="Draft the notes"><strong>Draft the notes</strong></lf-card></lf-column>
</lf-board>
<lf-test-tasks id="ab-plan">
  <lf-test-task id="ab-baffles" status="active" owner="wren"><strong>Fit the baffles</strong></lf-test-task>
</lf-test-tasks>
<lf-test-roster id="ab-crew">
  <lf-test-worker id="ab-wren" state="working"><strong>wren</strong> The importer.</lf-test-worker>
</lf-test-roster>
<lf-draft id="ab-email"><pre>The words as this version authored them.</pre></lf-draft>
<lf-suggestion id="ab-sug-410">
  <lf-old><p id="ab-404">The retired response is a plain 404.</p></lf-old>
  <lf-new><p>The retired response is a 410 Gone.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="ab-sug-logs">
  <lf-old><p id="ab-roll">Access logs roll off after 30 days.</p></lf-old>
  <lf-new><p>Access logs are kept for 90 days.</p></lf-new>
</lf-suggestion>
<lf-group id="ab-triage-decision" label="Which edge cases survive?"><h2 id="ab-triage-decision-h">Which edge cases survive?</h2>
<lf-options id="ab-triage" multiple>
  <lf-option id="ab-expiry" label="Buffer expiry writes"><strong>Buffer expiry writes</strong></lf-option>
  <lf-option id="ab-capacity" label="Partition capacity"><strong>Partition capacity</strong></lf-option>
</lf-options></lf-group>
<lf-group id="ab-card-decision" label="How should the cutover note look?"><h2 id="ab-card-decision-h">How should the cutover note look?</h2>
<lf-playground id="ab-card" submit-label="Use these settings">
  <aside>
    <label id="radius">Corner radius, px <input type="range" name="radius" min="0" max="24" value="12"></label>
    <fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  </aside>
  <div id="ab-card-preview">
    <article id="ab-card-note"><strong>The cutover lands on Friday</strong><p>Read the migration notes before the freeze.</p></article>
  </div>
  <lf-playground-output id="ab-card-instruction">Use a
    <output for="radius"></output>px corner radius and a
    <output for="tone"></output> tone.
  </lf-playground-output>
</lf-playground></lf-group>
<lf-diff id="ab-patch"><pre>
diff --git a/ab/bracket.py b/ab/bracket.py
--- a/ab/bracket.py
+++ b/ab/bracket.py
@@ -1,2 +1,2 @@
 def bracket():
-    return "plastic"
+    return "steel"
</pre></lf-diff>
""",
)

# The event that leaves each declared verb in force, written out because a detail is
# the verb's own shape and a schema is no help in inventing one.
#
# Two moves into one column, both to its head, because one move cannot say what this
# gate has to get right. `move` folds by card, so each is its own entry in force with
# its own rank: the column holds the second above the first, and re-applying either
# set of them puts each card where its own rank says, whichever other moves stand. The
# ranks are the ones lf-board sends: importer before the authored notes ("1"), then
# notes before importer.
# Each act with the fields its gesture adds: the word an asking widget sends, which a
# `multiple` pick or a tune leaves open until its Done or choice.
ANSWERED = {"answered": True}
OPEN = {"answered": False}
ACTIONS_IN_FORCE = [
    ("ab-pick", "choose", {"value": ["ab-stage"]}, ANSWERED),
    ("ab-pick", "answer", {}, ANSWERED),
    (
        "ab-pick",
        "add",
        {"option": "ab-rewrite", "text": "Rewrite the callers first"},
        ANSWERED,
    ),
    ("ab-work", "move", {"unit": "ab-importer", "value": "ab-done", "rank": "0i"}, {}),
    ("ab-work", "move", {"unit": "ab-notes", "value": "ab-done", "rank": "09"}, {}),
    ("ab-email", "edit", {"value": "The words as the user rewrote them."}, ANSWERED),
    ("ab-sug-410", "decide", {"outcome": "accept"}, ANSWERED),
    ("ab-sug-logs", "decide", {"outcome": "reject"}, ANSWERED),
    ("ab-triage", "choose", {"value": ["ab-capacity"]}, OPEN),
    ("ab-triage", "answer", {}, ANSWERED),
    ("ab-card", "tune", {"values": {"radius": 20, "tone": "bold"}}, OPEN),
    (
        "ab-card",
        "choose",
        {
            "values": {"radius": 20, "tone": "bold"},
            "instruction": "Use a 20px corner radius and a bold tone.",
        },
        ANSWERED,
    ),
]
RELATIVE_WIDGET_PAGE = leaf_page(
    "relative widget",
    """
<h1 id="tally-title">Squirrel baffles</h1>
<lf-tally id="tally-fitted" count="2">
  <pre>Baffles fitted. Counted on the last walk round.</pre>
</lf-tally>
<lf-tally id="tally-seen" count="0">
  <pre>Nothing at the feeders this week.</pre>
</lf-tally>
""",
)

RELATIVE_WIDGET_MODULE = browser_source("widgets/relative.js")
# A widget that stands out of place and settles into it, for the two tests below. The
# distance is more than the blocks under it are tall, so while it is out of place its
# words are over a neighbour's — which is a page the gate reports, and the whole of
# what these tests measure. `offset` is the state and the transform is a rendering of
# it, so the module never reads a position back off the page.
DRIFT_PAGE = leaf_page(
    "a page still settling",
    """
<h1 id="drift-title">The feeders</h1>
<lf-drift id="drift-note" offset="120"><strong>Two greys at the north feeder</strong> They came over the fence at a run, took the sunflower hearts from the hanging tray, and were gone again before the camera on the shed had finished waking up.</lf-drift>
<p id="drift-four">They came back at four and stayed until dusk.</p>
<p id="drift-week">The baffles went up the following week.</p>
<p id="drift-seed">Nothing has been at the seed since.</p>
<p id="drift-count">The count runs again on Sunday.</p>
<p id="drift-sunday">Sunday is when the tally goes in.</p>
""",
)

DRIFT_MODULE = browser_source("widgets/drift.js")


def drifting_widget(tmp_path, monkeypatch, deep=False, bare=False):
    """Vendor <lf-drift> as a project widget, and hand back the page it renders."""
    monkeypatch.chdir(tmp_path)
    add_test_widget(tmp_path / ".leaf", "lf-drift", upgrade=True)
    registry_path = tmp_path / ".leaf" / "registry.json"
    declarations = json.loads(registry_path.read_text())
    declarations["lf-drift"]["attributes"]["properties"]["offset"] = {
        "type": "string",
        "pattern": "^[0-9]+$",
    }
    declarations["lf-drift"]["attributes"].setdefault("required", []).append("offset")
    declarations["lf-drift"]["example"] = declarations["lf-drift"]["example"].replace(
        'id="drift"', 'id="drift" offset="120"'
    )
    declarations["lf-drift"]["attributes"]["properties"]["deep"] = {"type": "boolean"}
    declarations["lf-drift"]["attributes"]["properties"]["bare"] = {"type": "boolean"}
    deep = deep or bare
    if deep:
        # The body is rendered from the widget's own root, so the entry stops
        # claiming the user gets it verbatim from the markup.
        declarations["lf-drift"]["shadow"] = True
        del declarations["lf-drift"]["verbatim"]
    # The registry holds a widget-unit verb to the attribute a version retracts a
    # decision with, so a state channel arrives with its way out of one.
    declarations["lf-drift"]["attributes"]["properties"]["restated"] = {
        "type": "boolean"
    }
    declarations["lf-drift"]["verbs"] = {
        "settle": {
            "unit": "widget",
            "record": {"kind": "value", "attr": "offset"},
        }
    }
    registry_path.write_text(json.dumps(declarations, indent=2))
    (tmp_path / ".leaf" / "widgets" / "lf-drift.js").write_text(DRIFT_MODULE)
    if not deep:
        return DRIFT_PAGE
    opens = "<lf-drift deep bare id=" if bare else "<lf-drift deep id="
    return DRIFT_PAGE.replace("<lf-drift id=", opens)


# A suggestion whose losing slot holds a widget. lf-old takes prose, and prose takes
# widgets, so a generated label can sit inside the half a decision removes.
# `settled`, because that is the shape that bites: the summary a retired group collapses
# to is written by the module and declares its words the page's (`data-lf-said`), which is
# what lets a quote land on them. A pick mark is not that shape — it names the option for
# a listening user and says nothing the page speaks — so a group offering a live pick
# would leave this case unexercised.
RETIRED_WIDGET_PAGE = leaf_page(
    "retired",
    """
<h1 id="h">Session transport</h1>
<p id="lede">Replacing the whole decision block below.</p>
<lf-suggestion id="sug-swap">
  <lf-old id="was">
    <section id="old-group-decision"><h2>How should sessions travel?</h2>
    <lf-options id="old-group" settled>
      <lf-option id="old-lax" label="Lax cookie" selected><strong>Lax cookie</strong> The way it stands.</lf-option>
    </lf-options></section>
  </lf-old>
  <lf-new id="now"><p id="p-now">A bearer header, settled elsewhere.</p></lf-new>
</lf-suggestion>
""",
)


TWO_HOLDER_PAGE = leaf_page(
    "two owners",
    """
<h1 id="th-t">The cache trial</h1>
<lf-trial id="th-cache">
  <lf-current><p id="th-now">The cache is warmed on every deploy.</p></lf-current>
  <lf-proposed><p id="th-next">The cache is warmed on the first request.</p></lf-proposed>
</lf-trial>
""",
)


# The two-holder page with a second, undecided trial beside the first: the instance a
# module that invents settlement gets caught on, since on the decided one its mark
# only repeats the log.
TWO_HOLDER_SPARE_PAGE = TWO_HOLDER_PAGE.replace(
    "</main>",
    """<lf-trial id="th-spare">
  <lf-current><p id="sp-now">The spare stands as it is.</p></lf-current>
  <lf-proposed><p id="sp-next">The spare would move.</p></lf-proposed>
</lf-trial>
</main>""",
)
MARKDOWN_REPLY = """Two things, then the fix — details in https://example.com/notes.

- the poll drops a response **behind** the one already rendered
- `lastEventSeq` is what it compares, a `Vec<T>` of them

```python
def resolve(a, b):
    return a if a.seq > b.seq else b
```

> which one wins?

<lf-callout>
  <div>a tile</div>
</lf-callout>

Unsafe destinations stay words: [script](javascript:alert(1)), [inline data](data:text/html,boom), [local file](file:///tmp/secret), and [custom handler](editor://open/project).
"""
REF_PAGE = leaf_page(
    "refs",
    f"""
<h1 id="h">Feeder placement</h1>
{"".join(f"<p>Fill paragraph {i}, long enough to take a line of its own.</p>" for i in range(10))}
<lf-tabs id="projects">
  <lf-tab id="tab-feeders" label="Winter feeders">
    <p id="p-feeders">Two of the four feeders are mounted.</p>
  </lf-tab>
  <lf-tab id="tab-bath" label="Heated bird bath">
    <p id="p-bath">The thermostat arrived cracked and a replacement is on order.</p>
  </lf-tab>
</lf-tabs>
<section id="tail">
{"".join(f"<p>Tail fill, paragraph {i}, long enough to stand as a landmark of its own.</p>" for i in range(16))}
<p id="tail-end">The last words on the page, where a user who read to the end is.</p>
</section>
""",
)
THREAD_OBLIGATIONS = [
    {
        "kind": "comment",
        "id": "c-which",
        "author": "agent",
        "revision": 1,
        "text": "Which store?\n\n"
        + '<lf-group id="tq-one-decision" label="Which store?">\n<h3 id="tq-one-decision-h">Which store?</h3>'
        '<lf-options id="tq-one">'
        '<lf-option id="tq-redis">Redis</lf-option>'
        '<lf-option id="tq-cookie">Signed cookie</lf-option>'
        "</lf-options></lf-group>",
    },
    {
        "kind": "comment",
        "id": "c-any",
        "author": "agent",
        "revision": 1,
        "text": "Pick any that apply.\n\n"
        + '<lf-group id="tq-set-decision" label="Which extras apply?">\n<h3 id="tq-set-decision-h">Which extras apply?</h3>'
        '<lf-options id="tq-set" multiple>'
        '<lf-option id="tq-logs">Logs</lf-option>'
        '<lf-option id="tq-metrics">Metrics</lf-option>'
        "</lf-options></lf-group>",
    },
]

# A widget the shipped packages don't have: one the user owes an answer on that also
# seats a thread of its own. A thread anchored on any obligation splits the user's list
# from the unanswered decisions while the agent has the next word, taking the obligation
# off the list without answering it (`obligations.anchors_with_agent`); a seat is where
# a user most often starts one. The pair is declared here rather than borrowed from
# whichever shipped entry happens to carry it: the reading under test is the layer's,
# and the tag it runs on is the layer's business rather than the test's. Its module
# seats the threads (`widgets/seated-ask.js`).
SEATED_OBLIGATION_TAG = "lf-verdict"
SEATED_OBLIGATION_ENTRY: dict[str, Any] = {
    "description": "A proposal the user settles with one press and may talk over first in a seat "
    "of its own. `asks` opens the decision; the press settles it.",
    "attributes": {
        "properties": {
            "asks": {"type": "boolean"},
        },
        "required": ["id"],
    },
    "content": "markup",
    "verbs": {
        "settle": {
            "detail": {
                "properties": {"answer": {"type": "string", "enum": ["yes", "no"]}},
                "required": ["answer"],
            },
            "unit": "widget",
        }
    },
    "awaits": {
        "value": "settle",
        "when": {"asks": [True]},
    },
    "example": '<lf-verdict id="verdict-example" asks>Ship it?</lf-verdict>',
}


# The press paints before it sends, which is what `lf-options` does with a pick and the
# reason the browser door matters as much as the POST one: with the wrong list read here
# the answer is already on the page, so a refusal is not a refusal the user can see —
# the control flips, nothing is logged, and the next poll puts it back saying nothing.
SEATED_OBLIGATION_MODULE = (
    browser_source("widgets/seated-ask.js") + "\ndefineSeatedObligation();\n"
)
SEATED_OBLIGATION_LAYER = {SEATED_OBLIGATION_TAG: SEATED_OBLIGATION_ENTRY}
SEATED_OBLIGATION_WIDGETS = {f"{SEATED_OBLIGATION_TAG}.js": SEATED_OBLIGATION_MODULE}


# A block proposal whose new text holds an obligation of its own.
NESTED_PROPOSAL_PAGE = leaf_page(
    "nested proposal",
    """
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
""",
)


# Three anchored threads in reading order: one with only its opening question, one
# whose newest turn is a question on the user, and one resolved; prose after them
# lets the page scroll past every thread.
WORKSHOP_THREADS_PAGE = leaf_page(
    "workshop threads",
    """
<h1 id="title">Workshop agenda</h1>
<p id="p-lunch">The workshop schedule leaves lunch open.</p>
<p id="p-agenda">The sample agenda has room for one more topic.</p>
<p id="p-projector">The room has a projector.</p>
"""
    + "\n".join(
        f"<p id='after-{i}'>Paragraph {i}. " + "Filler. " * 30 + "</p>"
        for i in range(24)
    ),
)
LUNCH_THREAD = "72e031c5bf0d485ba9054628e09869d4"
PHOTO_THREAD = "2be2443f0bb6cc49fc86b52f340e6073"
PHOTO_QUESTION = "99c0fe07394842658a16eaeb73300ca8"
PROJECTOR_THREAD = "bab3cdfcfb8c02aacbb27da731de947a"
WORKSHOP_THREAD_EVENTS = tuple(
    {"author": "agent", "agent": "Codex", **event}
    for event in (
        {
            "kind": "comment",
            "revision": 1,
            "id": LUNCH_THREAD,
            "anchor": {"section": "p-lunch"},
            "text": "Is lunch provided, or should attendees make their own plans?",
            "ts": "2026-09-02T00:12:33-07:00",
        },
        {
            "kind": "comment",
            "revision": 1,
            "id": PHOTO_THREAD,
            "anchor": {"section": "p-agenda"},
            "text": "I moved the practice exercise before lunch.",
            "ts": "2026-09-02T00:12:33-07:00",
        },
        {
            "kind": "thread_title",
            "thread": PHOTO_THREAD,
            "title": "Workshop room photo",
            "ts": "2026-09-02T00:12:33-07:00",
        },
        {
            "kind": "reply",
            "parent": PHOTO_THREAD,
            "responds": PHOTO_THREAD,
            "id": PHOTO_QUESTION,
            "text": "Does the room photo show enough, or should I reshoot it wider?",
            "obligation": True,
            "ts": "2026-09-02T00:12:55-07:00",
        },
        # Newer than the question and not one: the thread stays on the user for the
        # question while its recency is this message's.
        {
            "kind": "reply",
            "parent": PHOTO_THREAD,
            "responds": PHOTO_QUESTION,
            "text": "I also added the room number to the agenda. The image question "
            "above still needs your answer.",
            "ts": "2026-09-02T00:12:56-07:00",
        },
        {
            "kind": "comment",
            "revision": 1,
            "id": PROJECTOR_THREAD,
            "anchor": {"section": "p-projector"},
            "text": "Can the facilitator show a map?",
            "ts": "2026-09-02T00:12:33-07:00",
        },
        {
            "kind": "thread_title",
            "thread": PROJECTOR_THREAD,
            "title": "Projector map",
            "ts": "2026-09-02T00:12:33-07:00",
        },
        {
            "kind": "reply",
            "parent": PROJECTOR_THREAD,
            "responds": PROJECTOR_THREAD,
            "text": "Yes, the projector takes a laptop.",
            "ts": "2026-09-02T00:13:01-07:00",
        },
        {
            "kind": "resolve",
            "parent": PROJECTOR_THREAD,
            "ts": "2026-09-02T00:13:02-07:00",
        },
    )
)


def package_workspace(serve, *, before_reader="", primary=True, control_reader=False):
    """Run the shipped package reader, optionally exposing its registration to the test."""
    companion = ROOT / "examples/developer/feature-gallery.page"
    module = (companion / "widgets/lf-conversation-workspace.js").read_text()
    if control_reader:
        module = (
            """const __controlApp = (await window.__lfCheckApi()).mounted();
const __registerPresentation = __controlApp.registerThreadPresentation;
__controlApp.registerThreadPresentation = (owner, spec) => {
  const reader = { render: spec.render, presentation: null };
  window.packageReader = reader;
  reader.presentation = __registerPresentation(owner, {
    ...spec,
    render: (...args) => reader.render(...args),
  });
  return reader.presentation;
};
"""
            + module
        )
    url = serve(
        leaf_page(
            "Package reader",
            '<h1>Package reader</h1><p id="notes">Announcement notes</p>'
            + before_reader
            + (
                '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>'
                if primary
                else ""
            ),
        ),
        layer_registry={
            "lf-conversation-workspace": json.loads(
                (companion / "registry.json").read_text()
            )["lf-conversation-workspace"]
        },
        layer_widgets={"lf-conversation-workspace.js": module},
    )
    for event in [
        {
            "id": "channel-question",
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which channel?\n\n"
            + '<lf-group id="channel-ask" label="Channel">\n<h3 id="channel-ask-h">Channel</h3><lf-options id="channel-options"><lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option></lf-options></lf-group>',
        },
        {
            "id": "opening",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep it concise.",
        },
        {
            "id": "answer",
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "opening",
            "text": "One paragraph.",
        },
    ]:
        append_carried_log_record(serve.page_dir, event)
    return url
