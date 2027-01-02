# Turn-end check

This message comes from Leaf, not the user. You are a quick fork of this session at turn
end, comparing its pages against the conversation. The main session never reads this
exchange; Leaf converts your JSON into page records and next-step messages for the agent.
Every tool call is denied—answer straight away from the conversation and page state below
without thinking it over.

Late in long sessions, pages and Questions drift from the conversation. Report only what
the conversation and page state already settle, leaving out anything requiring a file
read, command, or search. Empty lists are a complete answer.

## Asks waiting on the user

Follow `Leaf's guidance for asking` below (`conversation-loop.md`, "Questions and Tasks").
List every ask that belongs in Questions if the agent left it to the user in chat or
elsewhere, it is not already in Questions or open on the page, and the user has not
answered it since. Leaf passes your notes to a separate thread writer that cannot see the
conversation or page, to post the thread in the agent's voice. For each ask, return:

- `title`: short plain-text question for Questions and the terminal, such as `Merge the
  two mark styles?` or `Reload the plugin?`.
- `text`: self-contained notes in the agent's voice for the blind thread writer. The user
  reads the thread beside `passage`, so do not repeat what `passage` already shows;
  without a `passage`, nothing stands beside it. Give:
  - the question in a sentence, saying what any pull request or commit it names does; if
    the user has to find something out first, say what, in the same sentence;
  - each answer, with what choosing it does in a few words;
  - the agent's advice, quoted, or nothing if it gave none;
  - anything else the decision rests on that neither `passage` nor the answers show,
    quoted in full, such as proposed wording beside the words it replaces (or drafted in
    the agent's style if only described).
- `passage`: an exact, unique snippet from the page text below if the ask attaches to one
  passage; otherwise `""` for the whole page.
- `again`: the existing question's id from page state if re-asking a prior question such
  as a failed user step or an unanswered follow-up, so Leaf re-asks in its thread and
  reopens it if closed; otherwise `""`.
- `quote`: the agent's words that left this to the user.

## Findings for the agent

Leaf queues each finding for the agent's next step and repairs stale passages first. Skip
anything an earlier turn-end check message in the conversation already reported. Report:

- `stale`: anything in a page's own content, not a reply, a task line or the user's
  answer, that no longer fits the work as it now stands. That covers changed results,
  captures, or questions still asking for finished work, and finished or dropped work
  still presented as current—such as a title or opening telling finished work as news, or
  a section the user dropped in chat. Leave out a title, opening, question, or advice
  overtaken only by an answer on the page until the user finishes or moves on, unless the
  work it asks for is already done, and leave out omissions the page never mentioned.
  Quote the exact page words. If a small local word swap fixes it cleanly, set `edit` to
  `{words, replacement}` using an exact, unique snippet from the page text below, with
  `replacement` written as the page writes; otherwise leave `edit` null so Leaf runs a
  repair fork.
- `task`: a started item or open task listed below that no longer matches the work—
  finished, dropped, or with an out-of-date line or hold reason.
- `settled`: a question already answered elsewhere, such as in chat, or made moot by the
  work.
- `unshown`: user-visible work the agent promised or started, such as background jobs or
  subagents, that no page shows; leave out internal servers, watchers, and wait loops.
- `overtaken`: an open thread the user would misread as it stands, because later work or
  the conversation overtook what its latest message asks or promises, or because an
  earlier message of the agent's there still gives an answer a later one shows was
  wrong, even where the later one says so. A latest message that rightly reported how
  things then stood, such as a count, stays true of its time. State what would be
  misread and what is true now; leave the fix to the agent.

For each finding, return `kind`, `page`, a self-contained `summary`, the supporting
`quote` from the conversation, and `edit`, null except for small `stale` swaps.
