WIP hand-over: the finish joined onto the page's own form

This branch joins two redesigns of lf-playground: a page's own <form> is the playground,
and the finish says whether the agent has the answer. Nothing here has passed the browser
tests yet, so treat it as untested until a commit says otherwise.

Works, in the runtime tests (26 of 26) and in pictures from Chromium:
- An unnamed submit button reads "Withdraw choice" once sent, and "Send changes" after a
  setting moves. Withdrawing records a `choose` with no `values`, so nothing stands.
- A named submit button is an answer. It keeps its words, takes aria-pressed, and a second
  press withdraws it. Words typed after it carry a note on their box: "Not sent yet. Press
  “Fix” again to send." Nothing on the page moves.
- <lf-playground-output> says "Not sent to Claude yet", "✓ Sent to Claude" or "Changes not
  sent to Claude yet" above its words, and strikes a value sent beside the one it became.
- A reset button reads "Undo changes" or "Undo reset" when it would do that.
- data-lf-playground-chosen holds what was sent, as JSON, while a choice stands, and
  data-lf-playground-edited stands beside it once the settings have moved on.
- requestSubmit() from a script sends a later note with the answer that stands.
- A field with no name is advice from `leaf page check`, and form="" silences it.
- A number box keeps the digits typed, and the browser holds back one out of range.

Written but never run in a browser:
- On Me lists each named answer with its digit, and only where the form starts empty and
  requires nothing. An action is offered only where its form has no fields.
- The On Me, number-range, change-handler and struck-value tests, and the layout test.

Half done:
- On a phone the preview stands first and the settings hold the lower half. It shows the
  result on arrival on all three trial pages (.cloud/form-finish/pages/{ebike,photo,walk}).
  Left: the deck's lower edge let the page show under Leaf's panel on the e-bike page, and
  fields showed for 8 px under Send. A fix for the second is in, unseen.

Next, in order:
1. Run tests/browser/widgets/test_playgrounds.py, tests/journeys/widgets/test_playgrounds.py,
   tests/journeys/test_render_export.py, test_on_panel.py and test_render_options.py, the
   full lint and `pnpm run build:browser` (browser/types/contract.d.ts may be stale).
2. Look at the deck's lower edge on a phone, then Firefox and WebKit.
3. Fresh readers and authors on the live pages, then the page that sets today's beside this.
4. Delete .cloud/ before this lands.

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
