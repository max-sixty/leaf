# Codex has read the pull request as it was before the queue moved

It says land after one fix and three cuts. The fix is the one you have: a click that leaves a caret kept a whole file in plain ink; count a press only while the line is `:active`, and look again on pointer-up. Its test should carry the new drag through mouse-up before anything else is clicked, since the old test's last click hid the fault.

The cuts, where they still apply to the new shape. Take each that is right, and say which you didn't and why:

1. **One fewer copy of what the renderer draws from.** Pierre already exposes `renderer.diffCache`, so drawing in the language it was last given may need no field of ours (`plain`, `inked`). Keep whatever says a rendering has the colours it will ever have, since a failed grammar must count as finished.
2. **An outer `Stream.suspend`** round an effect that is already deferred until the Subscription runs.
3. **The 17 new lines in `packages/diff/defaults.css`** repeat `browser/styles/components/rendered.css:223-253`, the loading view. It extended that rule's selectors to a busy data widget still showing its own `pre`, and the raw patch kept its height, margin, ink and scrolling. Do this only if it is one or two selectors there; another session is editing `browser/`'s styles this morning, so keep the change that small.

Its rarer faults, to leave unless your change happens to end them: words selected in the author's raw patch are lost when the drawn lines replace it, and two patches that hold the same path can delay each other's colours, because the check compares only the path. The second is probably one line now: look inside this widget.

Two extra facts from it: Effect UI flushes on a microtask, so yielding between files alone gives one landing for each file, which is why the batches stay; and `afterPresentation` already counts the colouring towards the page's `arrived`.

Also: no new or edited `@scope` rule under `packages/`; Safari 26.5 breaks them and another session is converting them.
