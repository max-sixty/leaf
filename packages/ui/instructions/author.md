Select this package for operational pages (workspaces, dashboards, queues, patch
reviews, playgrounds, and interactive tools) and for technical reviews led by
benchmarks, comparisons, or diagrams. It gives the page a neutral canvas,
14 px system sans body typography, compact working spacing, compact headings
(`h1`–`h4`), `<hgroup>` eyebrows, ruled tables (scrolling sideways automatically in
document column flow, and native `display: table` in workspaces and non-flow
containers), themed native controls, and styled links, inline code, and
syntax-highlighted `<pre><code>` blocks, while keeping `<details>` free of vertical
padding and margins and leaving plain `<pre>` and `figure > img` without editorial
framing so disclosure trees, ASCII diagrams, and app layouts compose cleanly.

Add class `reading-prose` to a narrative section or article inside a `ui` page when
you want editorial scrolling tables everywhere (even inside non-flow containers), framed
figures, padded `<details>`, and wrapped plain `<pre>` blocks in that region without
affecting surrounding panes or trees. Islands keep `ui`'s heading scale so an island
heading stays below the page's title.

A theme that builds on this one is selected after it (`--package ui --package ./brand`)
and states only what it changes (`references/extending-leaf.md`, "Cascade layers, sheets, and tokens").
