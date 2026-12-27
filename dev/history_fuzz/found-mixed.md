# Found on `main` by the mixed histories

## A box closes as an undo takes its thread away, and the next letters run as keys

- **Doing**: taking back a comment with no signal, or on another device. Its thread still
  shows, and they type a reply in it. As the undo reaches the server the thread goes, and the
  box with it.
- **Lost**: every letter typed from then on, which run as Leaf's keys: of "It says two short",
  "two" is gone and "short" stands in a new box. "It says" waits under Drafts.
- **Steps**: `python dev/history_fuzz/mixed_undone_comment.py TREE own chromium`, and `other`
  for another device. The same in Firefox and WebKit, each way, on c2b37f23. On 09729e9a84
  "two" is lost too.

## A question refuses every answer once a version takes out an option they had picked

- **Doing**: picking an option of a question that takes several. The agent's next version
  leaves that option out. They pick another.
- **Lost**: the pick, and every later one, also after a reload: "Not saved — `<lf-options>`
  action 'choose' is invalid". The question shows nothing picked. Done then tells the agent
  that the option taken out is the answer.
- **Steps**: `python dev/history_fuzz/mixed_dropped_option.py TREE online chromium`, the
  same in Firefox and WebKit, on 8fdb491b5 and on dfa2026fc.

## A reply that was sent stays in the box as unsent

- **Doing**: replying in one thread from two devices while the server is down. Each refused
  reply goes back in its box. As the server comes back, Resolve on one device sends the words
  in its box, and the other's half-typed reply joins the draft.
- **Seen**: the sent reply stands in the thread and again, unsent, in the box, so it would be
  sent twice. No word is lost. Seen on 8fdb491b5 and on bbc9204d8, and in none of two replays,
  so it hangs on timing. The player passes it by as known, being close to those settled.
