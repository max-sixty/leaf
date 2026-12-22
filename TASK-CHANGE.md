# The playground in an exported copy

An exported copy of a page has nobody to send to. The session building on your branch asks for two things there, and I agree with both:

- **Disable the form's submit buttons while the `choose` verb is unavailable,** as the playground on `main` does. At `31df98552e` the note says it can't send, but the button still looks live. A reader playing someone who had been sent the file understood it from the greyed button and the sentence together. Keep the button reachable by keyboard if that costs nothing, so that a person who lands on it hears why. An exhibit keeps what it does now.
- **Let the note wrap when it says why.** The reason is about to become "this is a copy, so answer by replying to the message it came with", and at 390 px the one-line note cuts it off at "so answer by replyin…". `✓ Sent` and its Undo stay on one line in the button's box.

Try both in an exported copy of an example, at 390 px and at desktop width, in all three browsers. `tests/journeys/test_render_export.py` expects today's words for the reason; another branch changes them, so leave that line alone.

# Two changes to `lf-playground.ts` from another session

- #10727 (Scene settings stay through a reload) is on `main` since 09:11 PT and touches `lf-playground.ts`. Merge `origin/main` before you call the code settled again, and check that a page's own form keeps its Scene settings through a reload too.
- #10719, branch `new-widgets/tune-changed` at `38fbb3098f`, lands at about 10:00 PT. Your playground has the same `tune` rule, so make the same two edits now: Reset marks `Object.keys({ ...tuneValues($.props.state), ...$.model.retained })`, and `commit` returns early only through `const records = !isExplore(props) && props.state?.tune?.available; if (!records || same(set, tuned))`. Copy its test, "Reset while no tune can be recorded holds only what the record has to let go of", from `lf-playground-story.test.mjs`. Where your version has already dropped what one of these is for, leave it out and say so.

- Added at 09:30 PT: #10719's head is now `ad08832032`, with one more edit, commit `4b8efac2bf`, in `restore`. A field Reset has put back to the author's value follows the author when they revise it, even while the log still holds what the person had set: `const follows = needsSend && same(value, model.defaults[name]); candidate[name] = follows ? defaults[name] : value;`. Make it here too if your version can reach the case, and take the test as it now stands there (its second render revises the title).

# Examples whose styles counted on the playground's box

`lf-playground` no longer draws a box, so a container query on it, or a rule that sizes it as one, never applies. In `examples/payment-retry.page/payment-retry.css`, `#retry-runs` has to become `#retry-runs > form`, or the page is wrong on a phone. Look for the same fault in every example and fixture that styles a playground, and see each at 390 px beside `main`.

`leaf page reference` for the longest set its test tries is at 28,709 of 29,000 characters, so add no words to the guide.

# The shadow example's sliders under a finger

An iPhone moves a slider only from its handle, and the shadow example hides the handle, so a swipe across the bar does nothing. Another session is fixing today's `lf-shadow-workshop` on `launch/shadow-handle` (2 commits ahead of `main`, landing this morning): a handle people can see where a finger may be the pointer, and the card being changed kept in view on a phone. Your `examples/shadow-scale.html` rewrites that example and deletes the widget, so carry both into your version: when it's on `main`, merge and port it; if it isn't yet when you're ready, take it from the branch. Try it at 390 px with touch.

# Undo wearing an example's own button style

After a send, Undo stands outside the page's form, so a page's rule for every button in an element around the playground reaches it. In `examples/p-values.page/styles.css`, `#quiz button` turns Undo into a solid green block beside "✓ Sent to Agent"; it should be `#quiz form > button`, as `hc/form-first-next` has it at `46751d7223`. Look at Undo after a send in every example with a form playground, in light and dark, and fix the same fault wherever it shows. Add no mechanism to protect Undo from page styles.

Then push another commit whose subject is "playground code settled".

Delete this file in your last commit.
