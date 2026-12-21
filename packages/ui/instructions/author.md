Select this package for operational pages (dashboards, queues, patch reviews and
interactive tools) and for technical reviews led by benchmarks, comparisons, or diagrams.
It gives the page a neutral canvas, 14 px system sans type, and compact spacing and
headings (`h1`–`h4`).

A table scrolls sideways in its own box, so set `display: table` in page CSS to stretch
one to `width: 100%`. `<details>`, plain `<pre>` and `figure > img` get no padding or
frame of their own; add class `reading-prose` to a narrative section or article to give
them the `reading` look inside it, at this theme's heading sizes.

A theme that builds on this one is selected after it (`--package ui --package ./brand`)
and states only what it changes (`references/extending-leaf.md`, "Cascade layers, sheets, and tokens").
