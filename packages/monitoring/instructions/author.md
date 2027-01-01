Select this package for a page an operator watches: a release, with its current state,
checks, run log and rollback decision, or a running system's live latencies, rates and
saturation. Its `lf-metric` draws a reading from a source a poller keeps current, as a
number colored past the page's thresholds, a bar or a sparkline.

For readings that change while the page is open, such as latencies and rates, start a
poller that keeps a `metrics` source current and draw the readings with `lf-metric`; its
entry and the `metrics` contract it reads say how to write both. Where a widget on the
page follows the system itself and publishes `metrics`, `lf-metric` draws its readings
with no poller.

Lead with the release's current state: what is live, what stopped it or what comes next,
and any hold or escalation policy and deadline. Keep the supporting measurements, checks
and run log available, with observed values beside their required values. Keep reference
material from obscuring the state and the operator's next decision. Write the release's
identity and summary in the markup, so a feed update can't change the page's conclusion.
For a live log the user follows, bound its height as `references/page-layout.md`,
"Bounds and widths", describes.
