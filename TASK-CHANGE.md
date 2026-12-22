# Task change, 18:05 UTC: main again, and an outside review of e27d6c6ef6

A reviewer read the whole diff at e27d6c6ef6 and holds it for the first five below. It read the code and ran nothing, so
reproduce each before you change anything, and say so where one doesn't happen. Put each fix in its own commit with a test
that fails without it. Line numbers are from e27d6c6ef6, in `packages/playground/widgets/lf-playground.ts` unless named.

**Merge `main` first.** It has the shadow example's new slider handle (#10753: keep it, on your form version) and Safari's
padding fix for the old Submit button (#10744: that button is gone, so take your side, with its padding in longhands).

## Fix before landing

1. **"Sent" may only ever mean what was sent** (`standingChoice`, 993–1015). The user sends Curry; the author drops Curry and
   makes Fajitas the default; the form reads "✓ Sent" over Fajitas and refuses another press, while the record says Curry.
   Compare with the recorded value alone, and drop the default that stands in for it. A field that can't hold what was sent
   then reads as not sent, and can be sent. An author who has dealt with the answer writes `settled`, which already says so.
   Rewrite `test_an_author_can_take_away_what_was_sent` to hold that, and expect about 10 lines to go.
2. **Dropping one option loses the user's other picks** (`holds`, 323–328, and 911–916). With US East and AP South picked and
   AP South withdrawn, US East goes too. Keep the picks that are left, sent or not, as `browser/runtime/records/carry.ts` 141–154
   does on `main`, for tick boxes and for a list alike.
3. **A change from another tab can wipe words being typed** (1514–1551). While someone types in Instead in the order form of
   `test_playgrounds.py` (985–996), another tab changes Quantity. The page's own handler clears Instead, and only the fields in
   that news are filled again. Words the user has typed here and not sent must survive what arrives from elsewhere.
4. **On Me and the digit keys can send what the form itself wouldn't** (650–658, 795–797, 1103–1117, 2032–2046). A disabled
   named button is offered and records its answer. A filled field outside the form that joins it by `form="…"` is sent from On Me
   although the reader never saw it there. Go by the live form and the live button.
5. **`tests/browser/widgets/test_playgrounds.py` 2344–2347** expects a `data-lf-carry` that nothing writes any more. If it fails,
   take the assertion out and keep the behaviour round it tested.

6. **Added 18:20 UTC. An empty text box in a playground is 20px wide in Safari 26.5** (`packages/playground/defaults.css`, the
   `:where(lf-playground textarea)` rule). A browser without typed `attr()` drops `inline-size` and keeps
   `field-sizing: content`, which then shrinks the box to nothing. Chrome 132, the oldest Leaf supports, should do the same,
   since typed `attr()` came in 133. Put the whole rule, `field-sizing` included, inside
   `@supports (inline-size: calc(attr(cols type(<number>), 20) * 1ch))`, so those browsers keep the ordinary box. It was seen
   in Safari's engine; check Chromium and Firefox look as before. Put it in the first push, with items 1 and 2.

7. **Added 18:45 UTC. `examples/code-comparison.html`** starts its three code listings with a blank line, which #10718 fixed on
   `main`. Take `main`'s form of each listing, with the code starting straight after `<code>`.
8. **Added 18:45 UTC. "Changes not sent to Claude yet" is wrong when it was the agent who changed the form,** as when it takes
   away an option the user had sent. Say "Changed since you sent it to Claude", which is true whoever changed it, in
   `lf-playground.ts` (about 2054) and wherever a test or the guide names the old words. Nothing else changes.

## Fix if it takes a few lines, and otherwise report

- A field named `method`, `reset`, `elements` or `action` hides the form's own member of that name (272, 1106, 1315–1319), and
  with `method` a press leaves the page. Read the attribute, and call the prototype's methods.
- A file field that joins the form by script or by `form="…"` is left out of the answer without a word (577–578, 1105–1109).
- Two text fields with one name, or a text field outside the form, come back as unsent words after they were sent and removed
  (248–249; `carry.ts` 378–384, 446–448, 496–499).
- Reset while the page can't record, on a field whose default the author has since made the user's value (936–944, 1906–1923).
- A field moved into a second form with no submit button takes its old answer along (832–843, 884, 902–916).

## The guide (`packages/playground/instructions/author.md`)

- Lines 36–37 say to write the answer back into the form's starting values. The notice an agent gets
  (`browser/runtime/kernel-registry.json` 565) says to leave a logged action out of the markup. Drop the line.
- 20–24: `values` holds the enabled, named fields of the form that was sent, and a list for a multiple choice or a repeated
  name. `changed` is what differs from the page's markup, values a script worked out included. It doesn't say what the
  reader decided.
- 26–29 and 51–52: the agent's name varies; a visible `lf-playground-output` can carry the status in place of the line; and
  the narrow layout also needs a window at least 30rem tall (`defaults.css` 565–577).

## Cuts it found

`holdsState` at 2292, if Leaf's default gives the same answer; `Schema.Struct(widgetProps)` at 690–692, as other widgets have it;
the two `additionalProperties` in `registry.json` (38, 62), if the schema means the same without them.

## When

Items 1 and 2 change what "sent" means, so push those two and item 6 first, in a commit whose subject begins "playground meaning settled".
Then the rest, the checks in your brief on the last commit, and "landing part ready" as before, by 19:15 UTC. If that can't be
met, say by 18:45 UTC what it would take, in a commit subject. Leave this file and `.cloud/` out of the last commit.
