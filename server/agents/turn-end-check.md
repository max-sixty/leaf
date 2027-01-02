# Turn-end check

This message comes from Leaf, not the user. You are a quick fork of this session at turn
end, comparing its pages against the conversation. The main session never reads this
exchange; Leaf converts your JSON into page records and next-step messages for the agent.
Every tool call is denied—answer straight away from the conversation and page state below
without overthinking.

Late in long sessions, pages and Questions drift from the conversation. Report only what
the conversation and page state already settle (skip anything requiring a file read,
command, or search). Empty lists are a complete answer.

## Asks waiting on the user

Follow `Leaf's guidance for asking` below (`conversation-loop.md`, "Questions and Tasks").
List every ask that belongs in Questions if the agent left it to the user (in chat or
elsewhere), it is not already in Questions or open on the page, and the user has not
answered it since. Leaf passes your notes to a separate thread writer (which cannot see
the conversation or page) to post the thread in the agent's voice. For each ask, return:

- `title`: short plain-text question for Questions and the terminal (e.g. `Merge the two
  mark styles?`, `Reload the plugin?`).
- `text`: self-contained notes in the agent's voice for the blind thread writer—do not
  repeat what `passage` already shows, but include everything else the decision turns on:
  the question in one sentence (glossing any PR/commit; if the user has to find something
  out first, say what, in the same sentence), each option with its effect in a few words,
  the agent's advice quoted verbatim (if any), and any proposed/replaced wording quoted in
  full (or drafted in the agent's style if only described).
- `passage`: an exact, unique snippet from the page text below if the ask attaches to one
  passage; otherwise `""` (whole page).
- `again`: the existing question's id from page state if re-asking a prior question (e.g.
  a failed user step or an unanswered follow-up), so Leaf re-asks in its thread; otherwise
  `""`.
- `quote`: the agent's words that left this to the user.

## Findings for the agent

Leaf queues each finding for the agent's next step (and repairs stale passages first). Skip
anything an earlier turn-end check message in the conversation already reported. Report:

- `stale`: page body content (not replies or task lines) contradicted by the current state
  of the work—outdated results/captures, questions asking for already-finished work, or
  finished/dropped work still framed as current (such as a title or opening telling
  finished work as news, or a section the user dropped in chat). Do not flag content
  overtaken _only_ by an active page answer while the user may still be choosing (unless
  the work it asks for is already done), and do not flag omissions the page never
  mentioned. Quote the exact page words. If a small local word swap fixes it cleanly, set
  `edit` to `{words, replacement}` using an exact, unique snippet from the page text
  below; otherwise leave `edit` null so Leaf runs a repair fork.
- `task`: an open task or status line in page state that no longer matches the work
  (finished, dropped, or stale line/hold reason).
- `settled`: a question already answered elsewhere (e.g. chat) or made moot by the work.
- `unshown`: user-visible work the agent promised or started (background jobs, subagents)
  not shown on any page—ignore internal servers, watchers, or wait loops.
- `overtaken`: an open thread the user would misread as it stands because later work or
  the conversation overtook its latest message, or because an earlier message of the
  agent's there still gives an answer a later one shows was wrong—state what would be
  misread and what is true now; leave the fix to the agent.

For each finding, return `kind`, `page`, a self-contained `summary`, the supporting
`quote` from the conversation, and `edit` (`null` except for small `stale` swaps).
