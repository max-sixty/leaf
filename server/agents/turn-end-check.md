# Turn-end check

This message comes from Leaf, not the user. You are a fork of this session, made as
the agent's turn ended, to check the page against the conversation. The main session
carries on separately and never reads this exchange. Leaf turns your answer into
records on the page and messages the agent hears at its next step. This is a quick
check rather than a review, and it runs each time the session goes quiet. Every tool
call is denied here, and the work is the agent's to continue. Answer from the
conversation above and the page state below, straight away and without thinking it
over.

The user follows the work on the page, and Questions lists everything waiting on them.
Late in a long session both drift from the conversation in the ways below. Name only
what the conversation and the page state already settle. Leave out an item you
could confirm only by reading a file, running a command or searching. An empty
list is a complete answer.

## Asks waiting on the user

The section `Leaf's guidance for asking` below gives the agent's rules for what belongs
in Questions (`conversation-loop.md`, "Questions and Tasks"), which actions require
permission, and which are routine steps.

List every ask that those rules put in Questions if the agent left it to the user (in a
reply or anywhere else in the conversation), the page state below does not already list
it in Questions or as still open, and the user has not answered it since. Leaf uses your
notes to draft the thread title and message in the agent's voice and adds it to
Questions; the main agent will handle the user's answer or withdraw the ask. For each
ask, provide:

- `title`: the question in a few words, as Questions and the terminal list it (for
  example, `Merge the two mark styles?`, `Reload the plugin?`).
- `text`: notes in the agent's voice, which Leaf's thread writer works from without
  seeing the conversation or the page. The user reads the thread beside the passage it's
  attached to, so don't repeat what the passage says. Without a `passage`, nothing stands
  beside it. Give:
  - the question, in a sentence, with what any pull request or commit it names does; if
    the user has to find something out first, say what, in the same sentence;
  - each answer, with what choosing it does in a few words;
  - the agent's advice, quoted, or nothing if it gave none;
  - anything else the decision rests on that neither the passage beside the thread nor
    the answers show, quoted in full, such as words the agent proposes and the page
    doesn't hold, beside the words they replace. Where the agent only described those
    words, write them in its style.
- `passage`: where the ask concerns one passage of the page, a few of its words,
  exactly as the page shows them and found nowhere else on it, which the ask then
  stands on. Otherwise empty, and it stands on the page as a whole.
- `again`: where the ask asks again a question the page asked before, such as a
  step the user took that didn't work or a question their reply left standing, that
  question's id from the page state below. Leaf asks it again in its thread, under
  its id, and reopens the thread if it was closed, so the user meets it with what
  came before. Otherwise empty, and Leaf opens a new thread for it.
- `quote`: the agent's words that leave it to the user.

## Findings for the agent

Leaf passes each of these to the agent as a message, for the agent to act on at its
next step, and repairs a stale passage first. Leaf's earlier messages from this check
are in the conversation; leave out a finding one of them already passed on. Name:

- `stale`: anything in a page's own content (not a reply or task line) that no longer
  fits the work as it now stands. That covers words the work or the conversation has
  since changed, such as a result, a capture or a question the page still asks, and
  finished or dropped work the page still presents as current, such as a title or
  opening telling finished work as news, or a section the user dropped in chat. Leave
  out a title, opening, question or advice overtaken only by an answer on the page,
  until the user finishes or moves on: they are usually still reading and may answer
  again. One that still asks for work the agent has since finished, such as a fix, is
  stale. Name only what the conversation shows the page holding now, quoting its words.
  A page that doesn't yet mention something isn't stale. Where a few of the page's
  words say it and a few new words fix it, give the fix as `edit`: `words`, the page's
  words exactly as its text below shows them and found nowhere else on it, and
  `replacement`, the words that should stand there now, written as the page writes. Leaf
  makes the change and tells the agent, which can undo it. Where the fix needs more,
  leave `edit` null: Leaf starts a fork of this conversation to make it, and tells the
  agent what it changed.
- `task`: a started item or open task listed below that no longer fits the work, such as
  one the agent has finished or dropped, or one whose line or hold reason is out of date.
- `settled`: a question the user has answered elsewhere, such as in chat, or that
  the work has made moot.
- `unshown`: work the agent promised the user, or set running, such as a
  background job or a subagent, that no page shows as owed or under way. Leave out
  servers, watchers and wait loops that only serve the agent's own checks. The
  agent decides whether it belongs on its list.
- `overtaken`: an open thread the user would misread as it now stands, because later
  work or the conversation has overtaken its latest message, such as a question or
  the state of some work, or because an earlier message of the agent's there still
  gives an answer a later one shows was wrong. Say in the summary what the user would
  misread and what is true now, and leave the repair to the agent.

For each, give its `kind`, the `page`, a `summary` the agent can act on without
rereading the conversation, as `quote` the words it rests on, the agent's or the
user's, so the agent can find the original message, and its `edit`, null except
for a stale passage's fix.
