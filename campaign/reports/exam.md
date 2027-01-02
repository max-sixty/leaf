# The last check

`playground-next` at 44229e9b27, against 848c1791db, where the campaign began. Each fault
below was seen again on `playground-next` at cdabcdb429.

**Would anything have interrupted the person? Yes, on both builds.** On `playground-next`
the two worst are new: on a phone the page leaves what they are reading, and an early Undo
takes back words they typed.

## What was run

- The eight pages (six in `campaign/held/`, two newly made in `campaign/exam/`), 104 runs
  and about 4,900 acts on each build: a press, a drag, a key or a Tab stop. Presses lasted
  620 ms. No run failed.
- Chromium takes a finger held past 500 ms for a long press, which picks nothing, so its
  touch runs were made again with taps of 160 ms (`tap`).
- 28 rounds of send, change, answer, revision, go back and send (`exam-steps/`): three
  browsers on `playground-next`, and Chromium on the older build.
- The caption fault, planted in a copy of `receipt`, was reported on each mouse press in
  all three browsers, by finger in Chromium, and by key in Firefox. A WebKit tap can't
  show it, as Playwright has no finger there that stays down.
- The mends were tried together in a throwaway copy (`exam-mends.diff`). The repository's
  tests were not run on them.

## How often

| Fault | Older build | `playground-next` |
|---|---|---|
| Words that change and change back | 108 presses, on presets and options | 32 mouse presses, all on an ⓘ |
| Send moves from under the mouse | 0 of 9 | 9 of 9, on the three pages below |
| Send moves as a kept version is sent | no such row | 3 of 3 |
| Phone: a tap takes the words being read out of sight (`listing`) | 0 of 32 | 4 of 32, and 20 of 32 with Short set |
| Undo within half a second of pressing Sent loses earlier work | no such button | 8 of 8 |
| Undo after a preset or Reset, from a field outside the form (`receipt`) | 6 of 6 | 27 of 27 |
| Words lost as an answer or a revision landed | 0 of 7 rounds | 0 of 21 |
| A key press drops the keyboard's place (`seating`) | 192 of 192 | 192 of 192 |
| Something shown that isn't so (`listing`'s word counts) | page's own | page's own |

Chromium's finger runs add 20 options on `playground-next` whose words show while a held
finger rests on them and go as it lifts, having picked nothing. That isn't counted.

## Leaf's faults, most costly first

1. **The phone's page goes to the wrong change.** On `listing`, in Chromium and WebKit, the
   person reads the description and taps What's nearby. The page goes from 769 to 302, to
   the line that counts words, and the description is hidden. `follow` in `follow.ts` goes
   to the start of everything that changed, taken as one. Mend: judge each change by itself
   and go to the tallest, +8/−8. Tried: 0 of 32. `donation` and `retries` go to useful
   places.
2. **Undo soon after pressing Sent takes back the act before it.** On `quote`, in all three
   browsers, and `retries`: type a phone number, press Sent, press Ctrl+Z within half a
   second. The bar says Undone: Changed “Your phone or email”, and a second Ctrl+Z doesn't
   bring the number back. `PressedPreset` waits a second to record a version, where every
   other press is recorded at once. Mend: record it at once, +4/−1. Tried: 0 of 4.
3. **Undo after a preset or Reset takes back typing instead**, on both builds. On `receipt`
   the shop's details stand outside the `<form>` and join it with `form="choices"`.
   `pressedFromPreview` takes them for the preview and leaves focus there, so Ctrl+Z is the
   field's. Mend: ask the field for its form, +1/−1. Tried: 9 of 9 right.
4. **Send moves as it is pressed.** On `quote`, `seating` and `running-order`, in all three
   browsers, Send goes up 48 to 57 px on the first send and the pointer is on Sent.
   `drawVersions` adds the row under a button that stands at the window's foot or is
   centred; the CSS that puts the row above covers only a form that is its own scroller.
   Mend: keep the row's room from the start in an author's own layout, +3/−1, which costs
   about 45 px there. Tried: 0 px on `running-order`, 7 px on `seating`.
   In Leaf's own layout (`listing`), sending a kept version merges two rows and Send goes
   up 24 px. Mend, not tried: let the kept one stand until the next change, about 2 lines.
5. **The caption still changes while the mouse is down, on an ⓘ.** On `listing`, `donation`
   and `retries`, in all three browsers, once one ⓘ has been pressed, holding the next puts
   the caption back to the selected option's and closes the picture until release.
   `drawInfo`'s `blur` clears whichever ⓘ is aimed at; `drawOption` beside it guards against
   this. Mend: the same guard, +5/−1. Tried on `retries`: 0 of 18, against 15 of 18 without it. A picture kept open by a
   press still closes as the next is pressed.

On both builds, a press on an option that is let go beside it selects the option's words and
opens Comment, and in Chromium and Firefox leaves the keyboard on nothing. Labels' words can
be commented on, so this may be as meant.

## The pages' own

- `seating`: Space on a guest redraws every guest, and the keyboard is left on nothing
  (`render`). The next Tab starts from the first guest. Leaf's guide now tells authors to
  keep the control that was pressed; the page is older than that.
- `seating` and `running-order`: after the page's own Undo the keyboard is on nothing.
- `quote`: Add a room puts the new row under the pointer, so a second press is on its name.
- `listing`: Short says about 80 words and gives 107, and Long says about 230 and gives 286.
  Nothing in Leaf's instructions led to it.
- `receipt`: an arrow that moves a part moves with it, so a second press moves another part.
- `flower-bed`: the filter goes back to All plants on a reload.
