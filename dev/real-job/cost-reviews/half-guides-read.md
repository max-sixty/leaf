# What `half` no longer tells an author

The guides of `half` (`720cda155a`) read beside those of `main` (`b0cf5fb815`): each
instruction that is gone, or that now stands only in a guide whose condition wouldn't bring
an author there. The same instruction in fewer words isn't listed. The first group could
cost a user something; I'd put those back.

## Could cost the user something

| Gone, or out of reach | What could go wrong |
| --- | --- |
| **A page that compares approaches**: ask the question without prejudging it, take each approach to the same depth on the same example, list its open questions, mark advice as advice. It moved to `authoring-comparisons.md`, whose condition is options "the user judges by looking or trying". | Comparing databases, architectures or plans meets no such condition, so the author never opens it. The favourite gets the space, and its open questions go unsaid. |
| **Which patch a page keeps**: a frozen review takes a source id of its own that nothing overwrites, and only a live working view reuses one. It is in `authoring-evidence.md`, which `SKILL.md` now says a review's patch needs "none of". The diff package's guide still points there for it, so the two disagree. | After a mend the author loads the new patch into the source the review was read on. The page then shows the later patch where the person read the first one, in earlier revisions and threads too. |
| **A wide table with no theme.** `main` says a *themed* page scrolls a wide `<table>` or `<pre>` sideways. `half` says one "needs no wrapper", without the condition. A page without a theme keeps the browser's table. | A review usually has no theme, so a wide table runs past a phone's edge. `half` says something untrue here. |
| **One choice for a batch** is only for clear-cut proposals, and says why each is clear-cut. | One press approves several things the person would have judged apart. |
| **"… and its limits"**: the evidence beside a control comes with its limits. | A person answers without knowing what wasn't tested. The closing message still asks for it. |
| **"Keep a user request open until answered or withdrawn."** | A question is dropped before the user has answered it. `half` still asks for the reason. |
| **Reply in a thread when a revision *resolves the question* in it.** Only "completes the work" is left. | A question answered by changing the page looks unanswered in its thread. |
| **Reconcile Questions and Tasks when `tasks` isn't zero, or when handing over a review with proposals.** Only "where a count differs from what you expect" is left. | A task left open, or a proposal that never became a question, goes unseen. |

## Slight

| Gone, or out of reach | What could go wrong |
| --- | --- |
| Don't run `leaf server run` in a turn | It blocks the turn. `SKILL.md` still allows the command without asking. |
| Sent words stay in the log, and only presses can be undone | The agent offers to delete a message. |
| A bare page rule still reaches a widget's plain links, labels and inline `code`. It moved to `page-margins-and-layers.md`, for "styling Leaf's controls". | An author who styles `code` or `a` isn't thinking of Leaf's controls, and restyles a widget's by accident. |
| Language names come from `$languages.names` or an alias | A name Leaf doesn't know leaves code uncoloured. |
| Keep quoted text verbatim in an option's title, and keep the options' order in a table beside them | A title changes the user's words, or a table and its options run in different orders. |
| Vary only what the choice changes. It moved to `authoring-comparisons.md`. | Two diffs differ in more than the choice. |
| One answer shared between a case and a board. It moved to `authoring-comparisons.md`. | Two controls for one answer. `lf-board`'s entry still describes it. |
| End a question in a widget other than `lf-options` so that `awaits.when` stops matching | The question stays on the list. The widget's entry says how. |
| A static file or quoted passage goes in a text document widget. `authoring-evidence.md` is now for "a file on disk to show live". | Quoted text loses its line numbers. It still takes comments. |
| A sticky sidebar or footer for a compact decision, and taller ones in the page's flow | A less convenient decision on a long page. |
| Where the page shows what changed, one line beside the URL is enough | Longer closing messages. |
| A fresh author for *any* substantial new material. Now only "after a long session". | More pages written from the working notes. |
| A user's instructions: TOML literal strings, `$XDG_CONFIG_HOME`, long ones in a skill | A config file that doesn't parse, or is written where it isn't read. |
| Codex: do what `leaf server start` says if it refuses | The agent hands over a page that delivers nothing. |
| The end of a work list can carry a count, and a summary needn't carry the news | More clutter in a long-lived page. |
| Check the size of several packages' instructions first, and read `.description` for an unfamiliar name | A cut-off read. `half` says what to do after one. |

## The entries

- `lf-options`' example shows a picture in one option and none in the other, while
  `authoring-questions.md` says to show one in each "in the same frame as the others".
- `lf-option` no longer says to write in the option any consequence that its title and
  chips leave unstated. `authoring-questions.md` still says it.
- `lf-diff` and `lf-group` lost nothing an author of a review needs. The guide for
  worktrees moved whole into the entry of `lf-worktree-diffs`.
