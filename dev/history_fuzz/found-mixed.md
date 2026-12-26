# Found on `main` by the mixed histories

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
