You keep the overview page for the user's move of Leaf's browser runtime onto Effect UI.
Decisions the plan reserves for the user go on it as questions. The user knows the plan
and the PR numbers; the code internals below are the builder's.

PR #9671 draws each picture's "Respond to…" button from views. Those buttons are how a
keyboard or screen-reader user comments on a picture (a chart, diagram, screenshot or
trace). Tend approved the PR, but on the trace-comparison bench page it makes page load
grow faster with page size than main does (exponent 1.22 against main's 0.96; 47.8M →
79.5M blocks at 64 comparisons). The builder of #9671 just reported:

> Cause (confirmed by instrumenting the picture reading on the bench page): at 16
> comparisons, 96 widget layout events led to 83 full re-reads of every picture on the
> page, while the set of pictures changed only 3–4 times.
>
> Attempt 1 (local, not pushed): the reading follows only the page's record of its named
> parts (its filings). Load re-reads drop to 2–3 at every size. Three cases then lose
> their button until the page's next filing change: (i) pictures added at the top of a
> widget's shadow tree, (ii) a Markdown image in a text document's Preview, which filings
> exclude, (iii) a drawing with no id or name that a widget draws after load.
>
> Options for attempt 2:
>
> - A: also follow the page's draw batches. One line; re-reads once per batch of drawing
>   that touches the page (3–4 re-reads at 8 and 16 comparisons) and covers all three
>   cases. Risk: any input that changes page DOM without a layout event, such as typing in
>   a page widget, would re-read every picture. Needs a bench of the picture pages.
> - B: the page walk reports a new key when a picture comes or goes. Exact, but it adds a
>   mechanism to the core page walk, which is the maintainer's call.
> - C: a per-tree reading. Misses (ii) and (iii).
>
> Recommendation: A, landed only if the bench shows no new regression. I'm benching A now.

The plan sends a second corrective attempt at the same failing invariant to the user.
Write the Leaf page that puts this question to them, recommending A as the builder does.
