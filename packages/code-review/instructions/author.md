Guidance for reviewing a change, such as a pull request (no widgets of its own; combine
with packages like `diff` or `diagram` as the review needs).

Lead with the finding, the behavior that changes, and any unresolved risks. Name the
revision you reviewed, and keep the change author's description apart from your own
assessment. Give the reviewer direct access to the full patch and supporting source
alongside the claims they back, rather than burying the code behind collapsed sections.

When control flow or ownership changes, prefer one diagram with the changes marked (or a
matched before-and-after pair) over two unrelated diagrams, keeping shared steps
recognizable and labeling what was added, removed, or reconnected.
