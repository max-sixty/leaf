Guidance for reviewing a change, such as a pull request (no widgets of its own; combine
with packages like `diff` or `diagram` as the review needs).

Lead with the finding, the behavior that changes, and any unresolved risks, and include
the repository, reviewed revision, author, checks, and source link in the opening brief.
Keep the change author's description apart from your own assessment. Show beside each
finding, uncollapsed, the hunks and source lines it rests on, and keep the full patch on
the page for the user to check the rest.

When control flow or ownership changes, prefer one diagram with the changes marked (or a
matched before-and-after pair) over two unrelated diagrams, keeping shared steps
recognizable and labeling what was added, removed, or reconnected.
