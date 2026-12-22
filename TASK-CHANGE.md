# Three small things on the playground, before "landing part ready"

Another session's reviewer used `243f295cb8` through a page. Reproduce each on your head before you change anything, and delete this file in your next commit. Don't start the full check again until these are in: rerun only what they reach, then the whole of it once.

1. **Two tick boxes that share a name and a value come back wrong.** Two checkboxes named `food` with no `value`: ticking only Rice sends `["on"]`, and after a reload both Soup and Rice are ticked and the line says there are changes not sent. The form can't tell the two apart and neither can the agent, so a person is shown an answer they didn't give. `leaf page check` says nothing today. Refuse it there, beside the other playground checks in `src/leaf/source/structure.py`, in words that give the author the fix: each box needs a `value` of its own. The same for two radios with one name and one value, if that passes today. One test for the refusal. No second guard in the browser.
2. **A page's script that draws from the form misses the first drawing after a reload.** The guide (`instructions/author.md`, the sentence on listening for the form's `input` event) says Leaf sends that event when it fills the form. A page's own script starts after that, so it never hears it. Say to draw once as the script starts and again on each `input`. Check that the examples that do this follow it.
3. **Two container queries in `packages/playground/defaults.css`.** Chrome 135 to 148 never match a width query nested inside `@container style(…)`. If either of the two `style(--lf-full-height: 1)` blocks holds a width query, swap the two so that the width is outside; nothing inside moves. If neither does, leave the file.

**Weigh, and fix only if it's a few lines; otherwise list it in your report:** two text boxes that share a name and have ids of their own swap their words on a reload after the author reorders them. And a playground first published already `settled`, whose question was never open, takes a press as sent but records no answer and wakes nobody.

**From the other model's recheck of `28da73992e`,** which read the code and ran nothing. It found most of its faults fixed and nothing wrong in the held Enter, the double press, the presets or the forms' own names. Do these with the ones above:

4. **Taking away one of two tick boxes loses the other's pick.** US East and AP South share a name and both are ticked. The author withdraws AP South. One box is left, so the field turns from a list into a yes or no, the old list no longer fits, and US East comes back unticked, sent or not. A pick that is still offered must stay. Going the other way, one box that becomes two, must keep its tick too. One test for each way.
5. **The guide's narrow-layout sentence** leaves out that `controls="rail"` needs a container round it. `registry.json` has it right.
6. **Cuts:** the custom `answered` near line 2351 if Leaf's default gives the same answer, and the two empty `additionalProperties` on nested maps in `registry.json`.

**Declined, so leave as it is:** after a person sends, the author takes a whole field away, and the line still says "Sent". Everything the form still shows was sent, so nothing is waiting on the person.

**List in your report, don't fix:** an answer the page disabled can still be sent by Enter in a text field; two text fields with one name can come back as a draft once they are removed; so can a sent field that stood outside the playground; a file field added by script is left out of the answer without a word.

A small privacy change will also come to you, to merge in, once it has landed on `main`.
