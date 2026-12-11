Select this package for a page an operator watches: a release, with its current state,
checks, run log and rollback decision, or a running system's live latencies, rates and
saturation. Its `lf-metric` draws a reading from a source a poller keeps current, as a
number coloured past the page's thresholds, a bar or a sparkline.

For readings that change while the page is open, such as latencies and rates, start a
poller that keeps a `metrics` source current and draw the readings with `lf-metric`;
`leaf page instructions <page> --use lf-metric` prints how to write both.

Lead with the release's current state: what is live, what stopped it or what comes next,
and any hold or escalation policy and deadline. Keep the supporting measurements, checks
and run log available, with observed values beside their required values. Keep reference
material from obscuring the state and the operator's next decision. Write the release's
identity and summary in the markup, so a feed update can't change the page's conclusion.
For a live log the user follows, bound its height as `references/page-layout.md`,
"Bounds and widths", describes.

When rollback needs the operator's decision, ask beside the current state: an `lf-group`
whose label asks whether to roll back, holding an `lf-options` with a rollback
option and the alternative the release policy allows, such as holding until the
deadline. Name the exact candidate and stable releases in the rollback option, and say
what choosing it does. The pick reaches the coordinator as the operator's answer. Don't
offer a button that looks like rollback but does nothing.
