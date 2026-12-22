# The playground in an exported copy

An exported copy of a page has nobody to send to. The session building on your branch asks for two things there, and I agree with both:

- **Disable the form's submit buttons while the `choose` verb is unavailable,** as the playground on `main` does. At `31df98552e` the note says it can't send, but the button still looks live. A reader playing someone who had been sent the file understood it from the greyed button and the sentence together. Keep the button reachable by keyboard if that costs nothing, so that a person who lands on it hears why. An exhibit keeps what it does now.
- **Let the note wrap when it says why.** The reason is about to become "this is a copy, so answer by replying to the message it came with", and at 390 px the one-line note cuts it off at "so answer by replyin…". `✓ Sent` and its Undo stay on one line in the button's box.

Try both in an exported copy of an example, at 390 px and at desktop width, in all three browsers. `tests/journeys/test_render_export.py` expects today's words for the reason; another branch changes them, so leave that line alone.

Then push another commit whose subject is "playground code settled".

Delete this file in your last commit.
