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

## A file editor that a version takes out takes the last words typed in it

- **Doing**: typing in a file editor as a version without that editor arrives, which waits
  for them to leave it. They press Escape within about half a second of the last letter.
- **Lost**: what they typed since the editor last saved. It is in neither the file nor a
  draft, and nothing says so.
- **Steps**: `python dev/history_fuzz/mixed_editor_removed.py TREE 300 chromium`, on d1b485b1.
  At 100 ms the same in Firefox and WebKit, and in Chromium on 09729e9a84 and 8fdb491b5. At
  700 ms the words are saved. Seed 700061 met it, three replays of three.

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
