2027-01-02T09:49:14.393502Z The untracked files were my working copy of the recorder, and all of it is already pushed to `playground-campaign`. I removed the local copy rather than commit it to the session branch `claude/task-q9c916`, because that scratch is never meant to merge.

Before removing it, I compared all 312 files with the remote branch:
- **Identical:** 309 files match exactly.
- **Older versions:** `README.md`, `in_page.mjs` and `recorder.mjs` are unedited copies from an earlier commit there. Another machine has since updated them, and its versions are untouched.

The checkout is now clean, with no changes to Leaf and nothing left to push. The report above stands as written.
2027-01-02T09:48:53.171292Z Leaf's own controls mostly hold steady: about 2,800 recorded acts turned up seven small faults. In 1,367 pointer presses on core controls, no control moved or vanished while held and no press was lost.

The worst fault is that **a double-click on Resolve or Reopen undoes itself**. I repaired nothing. All seven faults hold on the commit I tested, 56dfd92. `main` has moved since. From its diff, none of the files I checked touches causes A, B, D, E or F; I didn't compare C's or G's.

## Can it see?
Yes. I planted words that change on press and change back, and a Resolve button that moves 20px as it is pressed. It reported both in all three browsers, 6 of 6 on the first try. That took a new page reader, judge and driver, about 500 lines, because the playground recorder only knew forms.

## Faults, most harmful first
None matches an open issue. The file numbers refer to the pictures archive.

- **A: a double-click on Resolve or Reopen undoes itself** (pictures 1, 2)
  - **What happens:** you double-click Resolve with unsent words in the card's reply box, and the thread ends up open again. Double-click Reopen in the panel and it ends up resolved.
  - **Count:** 12 of 12 for each, across Chromium, Firefox and WebKit. A double tap on Reopen does it too, 2 of 2. With an empty reply box, Resolve acts once.
  - **Where:** `samePlace` and `toggles` in `browser/runtime/annotations/composing/pointer-claim.ts`. #11776 made Leaf ignore a second click that would act on something new. Resolve and Reopen are the same button redrawn, so it slips through.
  - **Repair:** +1/−1. I tried adding `[data-lf-carry=resolution]` to `toggles`, and it fixed 6 of 6 in Chromium. I then reverted it.
  - **Would it interrupt work?** Yes, for anyone who double-clicks.

- **B: in `lunch-chat`, an arriving reply takes the message button from under a press** (picture 3)
  - **What happens:** you hold Add reaction, the chat slides 153px, and nothing happens on release.
  - **Count:** 3 of 3, one in each browser. Send still works, 3 of 3.
  - **Where:** `Arrived` and `ShowNewest` in the example's `lf-chat.js`. The core card and panel hold a reply back during a press; this widget asks for it at once.
  - **Repair:** about 5–10 lines, best in core where a widget's `release` is honoured (`primary-reader.ts`), so every package's chat gets it.
  - **Would it interrupt work?** Yes, in a busy chat.

- **C: Ctrl+Z right after Reopen does nothing**, and nothing says so (picture 10)
  - **Count:** 15 of 15: 11 in Chromium, 2 each in Firefox and WebKit. Every other act I undid came back, 321 of 321.
  - **Where:** Reopen leaves the caret in the empty reply box, where Ctrl+Z belongs to the text. `untouchedBoxes` in `records/undo.ts` makes an exception for sent or discarded words, but not for Reopen.
  - **Repair:** about 5 lines.
  - **Would it interrupt work?** Slightly.

- **D: the Page Map loses your row when the agent rewrites that passage** (picture 12)
  - **What happens:** the row is still listed, but the keyboard jumps to the search box. In a separate run where the passage was removed, Enter then opened a different thread.
  - **Count:** 3 of 3, one in each browser. A reply, or a sentence added above, keeps the row.
  - **Where:** `Refreshed` and `groupView` in `panel/page-map-dialog.ts`. The row is redrawn under a new heading.
  - **Repair:** about 4 lines, to refocus a row that still exists.
  - **Would it interrupt work?** Rarely.

- **E: Space held on a card button is lost if the passage is removed during the hold** (picture 4)
  - **What happens:** Resolve, Send or a reaction does nothing on release. Typed words are kept.
  - **Count:** 9 of 9 in Chromium, 2 of 2 in Firefox, 2 of 2 in WebKit. Enter is fine.
  - **Where:** `pressHeld` in `dom/press.ts` counts only the pointer, so `handsUnderWay` in `features/version.ts` lets the revision in.
  - **Repair:** about 10–15 lines. I wouldn't spend them, since a normal Space press is very short.

- **F: holding `c` a little too long types "cccccccc" into the comment box** (picture 5)
  - **Count:** 10 of 10 across the three browsers.
  - **Where:** the box takes focus on the first press and then receives the key's repeats (`base/field-keys.ts`).
  - **Repair:** about 3–5 lines.
  - **Would it interrupt work?** Only slow fingers.

- **G: unsent words drop out of sight after Resolve, if the passage is removed during the press** (picture 7)
  - **What happens:** the card normally stays open to show them. Here it closes, and the notice mentions only "Resolved". The draft is safe under Drafts and `g i`.
  - **Count:** 3 of 3, one in each browser.
  - **Repair:** about 5 lines, to offer Resume writing. I didn't trace the exact function.

No single repair mends two of these.

**Cosmetic only; I'd leave these:**
- "A newer page is ready" flashes as you send (40 presses, picture 6).
- "1 new" squeezes the card's title during a press (51 presses, picture 8).
- A `c` badge appears beside typed words (116 presses).
- When a passage is removed, its card redraws briefly before the panel opens (picture 9).
- An extra "This view" row shows briefly in Versions as a revision lands.

## A choice of the maintainer's worth another look
If a reply arrives while you move from typing to the card's header buttons, the card grows upward by 151px. The next press then lands on the message text. This happened on 10 of 10 presses across the three browsers (picture 11). The header comment in `margin-card.ts` records this as the maintainer's choice, so I don't count it as a fault. It is the one a person is likeliest to meet.

`lunch-chat` does the same to a resting pointer, 3 of 3.

## What held
- **Typing while the agent acts:** 130 of 130 texts and carets were exact. That covers replies here and elsewhere, rewrites, removals, and two revisions within a second.
- **Held presses:** every Send, Comment, Resolve and Reopen with something to do was recorded once. The one exception was right: a reply had already reopened the thread.
- **Let go off the control:** nothing was recorded. **Double press on Send, Comment or a reaction:** recorded once.
- **Single scenes, the same in all three browsers:**
  - reading a long thread
  - list order and row focus
  - a selection through two revisions
  - search, `?` help and folding the panel
  - half-written comments and drafts in two threads
  - the `q` and `t` walks
- **Links (Chromium only):** previews and heading links held. Previews were tried with a reply and a revision, heading links with a revision. My clipboard was blocked, so I saw only the "Link not copied" path.
- **Other pages:** `incident-report` (Chromium), `payment-retry` (Firefox), `how-it-works` (WebKit) and `feature-gallery` (Chromium) had no fault in 360 acts. `thread-panel-gallery` had none in four held presses in Chromium.

## What I couldn't check
- WebKit touch can only tap, not hold. Nothing ran on a real phone or with its keyboard.
- On a phone, I didn't rewrite the passage being commented on.
- 189 keyboard acts couldn't reach their control by Tab, so I left them out of the counts. Two more failed in Firefox, and three in other runs.
- Most combinations ran once. The machine was heavily loaded, so short flashes may look longer than they are.
- The recorder can't judge whether a movement feels wrong; I looked at film for A to G.

## Where it is
The recorder (`recorder-leaf*.mjs`, `README-leaf.md`) and 64 run files (6 MB) are pushed to `playground-campaign`. The run files are in `campaign/recorder/runs/wider/leaf-controls/`. There is no pull request. The pictures are in `leaf-controls-pictures.tgz`, which I've sent.
