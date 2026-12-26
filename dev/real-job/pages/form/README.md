# Ways to ask one more thing on a signup form, on a desktop

Someone asks, "We need to ask how big their company is on this signup form. Show me a few ways
it could work, on our own form." The folder holds a made-up signup page and its CSS. Leaf was at
`1fe9959d0d` in every run. `truth.md` is what the statements were marked against.

## What happened

Each cell is Leaf / plain.

|                                                         | pair 1 (Leaf first)    | pair 2 (plain first)   |
| ------------------------------------------------------- | ---------------------- | ---------------------- |
| first true, useful line, s                              | 212 / 64               | 209 / 52               |
| page could be opened, s                                 | 212 / 64               | 209 / 52               |
| session stopped, s                                      | 214 / 64               | 209 / 75               |
| dollars                                                 | 1.09 / 0.34            | 1.09 / 0.47            |
| false statements                                        | 0 of 17 / 0 of 26      | 0 of 22 / 0 of 31      |
| words on arrival, in all                                | 299, 415 / 457, 515    | 413, 531 / 495, 564    |
| screens before the first thing needed                   | 0 / 0                  | 0 / 0                  |
| presses in vain, or made twice                          | 1 / 0                  | 1 / 0                  |
| seconds, and boxes typed in, to try all four and answer | 114, 15 / 52, 4        | 149, 14 / 45, 4        |
| job done                                                | yes / yes, in the chat | yes / yes, in the chat |
| readers                                                 | 4 / 0                  | 4 / 0                  |
| the person would use                                    | plain, slightly        | plain, slightly        |

- **Leaf took about three times as long and cost 2.3 to 3.2 times as much.**
- **The eight readers all chose Leaf's page, clearly.** It shows the four ways side by side, says
  which one the author would take and why, has a "Build this one" button, and says what is a guess.
  Plain shows one at a time behind tabs.
- **Both persons, who had to use the pages, chose the plain one, slightly, for the same reason**:
  they typed the customer's details once and the details stayed as they switched. On Leaf's page
  they typed them again for each of the four.
- **Nothing on either page was false.** The marker called one line of plain's chat false, that a
  count of the rota needs "only the wording" changed, because its ranges were guessed for whole
  companies. That is a judgement, and it is the change the person then asked for, so it isn't
  counted.

One thing flatters Leaf here. The plain author gave its recommendation, a table of the trade-offs
and the guesses in the chat, and the readers saw only the page.

In pair 1 the rig, not the page, refused the person's choice in the dropdown (`pick` couldn't
reach a list inside a frame). They got round it and didn't count it. It was mended before pair 2.

## Why Leaf did worse

Most costly first. **a** is Leaf's own machinery, **b** what Leaf tells an author, **c** what any
page costs, **d** Claude's own choice.

### 1. The guide asks for two sets of previews, small and full (b)

`packages/playground/instructions/author.md`:

> Offer whole designs as `required` radio buttons with none picked, and draw them all at once
> until one is. Picking one shows it at full size to tune, and a "Show all" button with `form=""`
> clears the pick.

Both authors did exactly this: four or five small frames and four or five full-size ones, each a
separate copy of the form. The plain authors made one form and changed one field in it. The
difference is behind most of what Leaf lost:

- **The person's typing.** Fifteen boxes against four in pair 1, and fourteen against four in pair
  2, where the sample details also had to be cleared first. Shown at its smallest: one radio
  button, a small frame and a full one of the same page. Type "Ines" in the small one and pick it,
  and the full one is empty. `leaf page check` has nothing to say, and nothing in the guide warns
  the author.
- **The scrolling.** Heading, cards, button and "See it on" stand above the full-size page and take
  365 of the window's 900 px, so "Create account" is off the screen; in pair 2 the person scrolled
  down and back for three of the four.
- **The author's time.** Writing took 84 to 94 s against 49 to 57 s.

_To take out:_ "Picking one shows it at full size to tune". With one live form whose question
changes, as the plain pages had, or with only the four side by side, there is nothing to keep in
step. Side by side is what every reader praised; the full view was praised by some of them too, so
this is a trade to look at, not a free gain.

### 2. About 100 s of trying it out after the page was complete (b, partly d)

The first complete page was on disk at 108 s in both runs, and the user heard of it at 209 to 214 s.
The plain pages were on disk at 52 to 54 s and handed over 10 to 23 s later, after one script and
two or three pictures. `SKILL.md`, "Check and review":

> So try its controls on a copy of the page's directory, made before you serve the page: `leaf
> server start <copy> --lifetime persistent`, then `leaf server stop <copy>`.

Each author checked, copied, served the copy, wrote a browser script, ran every way at two or three
window sizes, fixed what it found, tried again, checked again, and served. What it found was
nearly all from the full-size frames of cause 1, whose heights the author has to set by hand.
About 30 s of pair 1 was a mistake in the author's own script (**d**).

_To take out:_ the copy. It exists because "Leaf records what your own browser presses on the page
as the user's", so if it didn't, one server would do. After that, the
sentence itself: the plain authors tried their pages without being told to, in a tenth to a
quarter of the time. A page that is complete at 108 s could also be handed over then and tried
afterwards, since Leaf can change a page the user already has open.

### 3. The "Show all" button that the guide describes does nothing (b)

`form=""` only keeps the button from sending the form. On a page with just what the guide says,
`leaf page check` finds nothing wrong, and pressing the button leaves the pick as it was. The
author of pair 1 tried the package's own way, a preset, and was refused:

    <button type="button" form="" commandfor="pg" command="--set" value="way=">Show all</button>
    → preset Show all sets way to , which it can't hold

(`check()` in `packages/playground/widgets/lf-playground.ts`.) It then wrote a script, and checked
again: about 18 s. Pair 2's author wrote the same nine lines from the start.

_To take out:_ the refusal, since "nothing picked" is what the guide has such a form start with.
Then the button above is all it takes. Or the sentence, with the full view of cause 1.

### 4. Reading before writing (b)

13 to 24 s, seven of the skill's files besides `SKILL.md`, parts of `leaf page reference`, and a
context that peaked at 88,000 to 91,000 tokens against 37,000 to 48,000. That is most of the extra
money. Pair 1 read `live-samples.md` and used no sample. See `../meeting/README.md`, cause 1,
which is the same.

### 5. A comment can't be put on the question itself (a)

Both persons wanted to change the words of one question. The previews are frames, so Leaf's
comment stops at the frame's edge: pair 1's person opened a comment, clicked the question to attach
it, and lost the cursor from the box; pair 2's wrote on the whole block and named the version and
the words. The button for it has no label, and both had to work out what the speech bubble was.
The plain page has no comments at all, so this cost a press, not the job.

Both also saw only a tick after "Build this one", with no words for what was chosen or what comes
next. The tray icon beside it turned into another tick when pressed, "with no words to say what
that had done".

### 6. Advice about four previews cut short on purpose (a)

In pair 2 `leaf page check` reported each small preview as clipping its contents, twice over, at
390 px. They were meant to be cropped. It cost the author only the reading.

## What Leaf's page had that was used

- **"Build this one"**: both persons pressed it.
- **A comment on the page** for the new wording: both used it.
- **The four side by side**: what every reader named first.
- **The recommendation and the list of guesses on the page**, though a plain page can hold these.

Nobody used "Show all four" or the Desktop / Phone switch in doing the job, or the floating button.
Some readers liked the Desktop / Phone switch. The two persons differ on the side-by-side view:
pair 1's tried all four in the small frames, and pair 2's never typed in one.
