# Found on `main` by the mixed histories

## An answer in their own words is lost if they comment on the question and load the page again

- **Doing**: on a slow connection, they type an answer of their own to a question and press
  Enter. They select a word of the same question and start a comment there. The page is
  loaded again before the server has taken the answer.
- **Wrong**: the answer is in no log, box or draft, and nothing says so.
- **Steps**: `python dev/history_fuzz/mixed_own_reloaded.py TREE none 0 chromium 300 60 comments`.
  Seed 800967 lost one with nothing arranged.
- **Where**: all three engines on d51566fb54. In Chromium also on 954c86a4d6, cbcf76c339,
  d1b485b1, 8177daf146, 8fdb491b5 and `widgets/joined-fields`. Not in 12 tries on 09729e9a84, 10 of them in Chromium.
- **Cause**: the comment has the page tell the server that the answer's draft is done with,
  while the answer is still on its way. The loaded page gives the words back to the server,
  which answers `settled` with no record, and the page drops them as sent.

## A box that edits a comment closes as the comment is taken back on another device

- **Doing**: editing their own comment, as the same person takes that comment back with Ctrl+Z
  on their other device. The box closes, and they type on.
- **Lost**: the next letters, which run as Leaf's keys. Of "It says two short", "two " is
  gone. The letters before stay as a draft, and the ones after stand in a new comment box.
- **Steps**: `python dev/history_fuzz/mixed_undone_comment.py TREE other chromium edit`. The
  same in Firefox and WebKit on d51566fb54, and in Chromium on 09729e9a84, d1b485b1 and
  `widgets/joined-fields`. A reply box stays open there (#12140). Seed 910008 met it.
- **Known, and left as it is**: one person has to edit a comment and take it back elsewhere
  within the same second.

## Words typed in a file go as the page is loaded again, if another device's come back then

- **Doing**: typing in a file with no signal on one device, then in the same place on
  another. The signal comes back on the first, and within half a second the page is loaded
  again on the other.
- **Wrong**: at times what was typed there since the last pause is nowhere: not in the file,
  a box or a draft. No crash is needed, and nothing says so.
- **Steps**: `python dev/history_fuzz/mixed_file_two_devices.py TREE webkit 20 reload`, on
  d51566fb54, about 1 try in 30. None in 19 on 09729e9a84. Seed 800441 lost a whole phrase.
- **Cause**: two pages write one draft at once, and the join can't tell which page changed
  which field (`browser/runtime/records/drafts.ts`). Mended on `widgets/joined-fields`.
- **The same with one device and a good signal**: `mixed_file_reloaded.py TREE tab webkit 20`.
  They type in a second tab of the browser, go on in the first, and load it again. 1 try in 41
  in WebKit lost the letters since the last pause, and none in 40 in Chromium. With `claude`,
  who writes the same line on disk, none in 40 in Chromium and none in 41 in WebKit.

## A tab in view that crashes as nothing answers loses what was typed since

A phone that is locked, or shows another app, tells the page first, and every box then keeps
its words on the device. A page process that dies in view, while requests neither answer nor
fail, takes what was typed since they stopped answering, in every box and all three engines.
On d51566fb54 and 09729e9a84: `python dev/history_fuzz/mixed_stalled_tab.py TREE comment bare
2000 webkit`, and `hides` for `bare` for a phone.

## Ctrl+Z after "Use file version" gives nothing back if the agent writes the file again

- **Doing**: their line of a file clashes with the agent's. They press Use file version, and
  think better of it. The agent has meanwhile written the file once more.
- **Wrong**: Ctrl+Z, which otherwise gives their words back, gives nothing back.
- **Steps**: `python dev/history_fuzz/mixed_choice_undone.py TREE after chromium`, the same in
  Firefox and WebKit, on cbcf76c339, and in Chromium on 09729e9a84. With `never` the words
  come back. Seed 700453 met it.

## A form's setting they took back with no signal is sent once the signal returns

- **Doing**: ticking a box of a form with no signal, and pressing Ctrl+Z. The page says
  "Undone" and shows the box unticked. The form is changed on their other device meanwhile.
- **Wrong**: as the signal returns, the tick they took back is sent. It stands on both
  devices, and the agent is given a setting the person had withdrawn.
- **Steps**: `python dev/history_fuzz/mixed_undone_setting.py TREE other chromium`, the same in
  Firefox and WebKit, on cbcf76c339 and d1b485b1. On 09729e9a84 the undo stands. With `alone`,
  and with `pick` for a question, it stands too. Seed 700124 met it.

## A reply box closes as its thread is resolved on the person's other device

- **Doing**: opening a reply box, still empty, as the same person resolves the thread on
  another device. The box goes, and they start typing.
- **Lost**: the letters, which run as Leaf's keys. Of "It says two short", "It sa" is gone and
  "ys two short" stands in a new comment box on the page's heading. In seed 700127 all of the
  words went into another field of Leaf's and were gone at Escape.
- **Steps**: `python dev/history_fuzz/mixed_resolved_box.py TREE device 1200 chromium`. The
  same in Firefox and WebKit on cbcf76c339, and in Chromium on d1b485b1, 09729e9a84 and
  8fdb491b5. With `agent` in place of `device` the box stays: #12041 mended that, and names a
  resolve in another window as what it leaves.

## A file's words are kept nowhere while the editor saves again after a failure

- **Doing**: typing in a file editor with no signal. The save fails, and Leaf keeps the words.
  The signal returns, or they type on, and the editor saves again.
- **Lost**: as that save starts, Leaf throws the kept words away, before the server has them.
  The editor reads "Auto-saves" for as long as the save takes, where a slow save otherwise
  reads "Saving changes…" and keeps the words after a second. If the browser drops the tab,
  or ends, before the save gets through, the words are in neither the file, the box nor a
  draft, and nothing says so. A tab closed by hand keeps them.
- **Steps**: `python dev/history_fuzz/mixed_retried_file.py TREE 200 ended chromium`, on
  d1b485b1 and 4a6a8687c7. The same in WebKit, also at 4000 ms. In Firefox it lost them in
  one of five. On 09729e9a84 a tab dropped by the browser gave them back. Seed 700105 met it,
  two replays of three; on 4a6a8687c7, one of four.
- **Where**: `lf-file-editor.ts`, `wordsAtRisk`: a retry clears `failure`, and `slow`, which
  would keep the words, doesn't come on: probably the read before the save, as it settles,
  cancels the save's own wait (`WaitForFile`). That last part is read from the code, not tried.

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
  700 ms the words are saved. Seed 700061 met it, three replays of three. Mended by #12118:
  on 4a6a8687c7 the script keeps the words at 100 and 300 ms in three engines, and the seed
  holds three times.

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
