Use `lf-timeline` when the reader needs the order of events between actors (such as
racing jobs, a retry storm, or a service handoff) or a before-and-after run comparison.

Do not hand-draw a timeline in SVG or add your own playback controls.

Illustrative millisecond times are fine when the prose says so. When using `start` for
clock time, leave clock times out of event labels. In a multi-run comparison (`lf-run`),
keep the same lanes in the same order across runs and prefix event ids per run so they
stay unique across the page.
