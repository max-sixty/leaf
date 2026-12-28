# Does the letter fix hold when two devices share a page?

The fix ends the fault it was written for. Two older faults beside it remain, and it brings
two new ones, both rare.

**What was compared.** "Fixed" and "unfixed" below are:

|                  | fixed                                                                    | unfixed               |
| ---------------- | ------------------------------------------------------------------------ | --------------------- |
| before the merge | `claude/letter-undone-words` (db982a0c6) merged with `main` at 6925e75dc | `main` at 6925e75dc   |
| after it         | 9220f7d98                                                                | its parent, f53fcbf01 |

The two fixed trees hold the same letter code, as do the two unfixed ones. Part A and seeds
9100000 to 9100185 of part B ran on the first pair; the rest of B, the replays of C and every
hand-made case ran on the second.

## A. History 800812

|         | runs that lost the words |
| ------- | ------------------------ |
| unfixed | 5 of 5                   |
| fixed   | 0 of 5                   |

## B. Fresh histories

624 histories, seeds 9100000 to 9100623, each on both versions, played by `letters.py`. It
is the player of `claude/task-399v7g` at e9d8e6961, weighted towards one letter on two
devices, with steps for Resume writing, for Edit with nothing typed, and for saving and
undoing. It also stops where Save or Escape closes the editor, the letter lacks words the
editor held, and the page doesn't say so.

| what stopped the history                                              | fixed  | unfixed |
| --------------------------------------------------------------------- | ------ | ------- |
| Save does nothing and says nothing (the fault that was fixed)         | 0      | 9       |
| the same cause: words closed unsaved, then typed over (9100622)       | 0      | 1       |
| fault 1: Save drops a paragraph the editor showed (9100288; 9100200)  | 1      | 1       |
| fault 4: undone words come back unasked, here doubled (9100100)       | 1      | 0       |
| words an undo took back, then replaced by new typing                  | 30     | 23      |
| two saves of one paragraph, where the later stands (9100105, 9100557) | 0      | 2       |
| an agent's version that arrives as the letter is saved (9100212)      | 1      | 1       |
| **stopped**                                                           | **33** | **37**  |
| held                                                                  | 591    | 587     |

No history failed to be judged. Every stopped history was replayed once more on each version
and cut on the version that stopped first. Moves meet at slightly different moments each
time, so a seed can stop on one version and hold on the other without the code differing.

## C. The faults

"Letter" is what stands on the page, "box" the open editor. `hand.py` plays each case below
in plain Playwright. Faults 1 to 3 gave the same result in Chromium, Firefox and WebKit on
the fixed version; fault 4 was tried in Chromium only.

### 1. Save drops a paragraph the person sees in the box (both versions)

Moves (`two_paragraphs_idle`): the letter has two paragraphs. B changes the first and saves.
A presses Edit. B undoes. A, whose box still shows B's paragraph, types in the second
paragraph and presses Save. The page says "Edited the draft", but the letter has the _old_
first paragraph with A's second. B's words are then in no letter and no draft, and Resume
writing doesn't find them.

A's own words go the same way (`two_paragraphs_slow_drafts`) if A typed the first paragraph,
B saved and undid it, and A heard of the save before it heard that the draft had gone. This
needed the drafts to reach A a second late; at ordinary speed it didn't happen in 4 tries.

Cause: A's edit records the words it began from (`over`). Those are the words that were then
undone, so at Save `joined` takes their undoing for a change somebody made to the letter.

Smallest rule: _an edit begun from words that an undo has taken back is an edit of what
stands now._ `moveEditOver` in `records/undo.ts` does this on the device that undoes.

### 2. Save still says nothing where the box holds just the undone words (both versions)

Moves (`same_in_open_editor`): A types and stops, with the box open. B presses Edit, Save and
undo. A presses Save. A's box closes, the letter is unchanged, and nothing is said. Clicking
away does the same (`same_click_away`). The words stay in the draft: Resume writing on A finds
them, but Edit opens without them, and typing there replaces them for good. It needs no
network trouble. The same happens where A has only rubbed out part of those words while
offline (`shorter_than_undone`); A's cut is then lost too.

### 3. New with the fix: words typed offline that match, or are part of, the undone ones

Moves (`same_retyped_offline`): A, offline, types a sentence. B types the same one, saves and
undoes. A comes back and presses Save. Unfixed, A's words are saved. Fixed, nothing is saved
and nothing is said. A likelier form (`part_of_undone_offline`): A, offline, cuts the letter's
last sentence. B adds a sentence, saves and undoes. A comes back and presses Save. Fixed, the
box closes, the letter is unchanged and A's cut is gone. Unfixed isn't right either: it puts
B's undone sentence in A's box and saves that.

Cause of 2 and 3: the draft store holds one text for both devices. Where one text holds the
other, joining keeps the longer, here the undone words, with their `undone` mark. The letter
then reads A's open box as holding nothing unsent, whatever A typed.

Smallest rule for 2 and 3: _Save sends the words the box shows; `undone` decides only whether
a closed letter opens on them._ The Model already has those words (`text`), so `SaveEdit`
would take them from there rather than from `unsentEdit`.

### 4. New with the fix: undone words come back, and are saved, though nobody asked

Moves (`two_undos_then_reload`): B saves twice. A undoes the second save, and B at once undoes
the first, before B hears of the draft that A's undo wrote. A loads the page again: the box
opens on the undone words. A clicks elsewhere, and they are saved and sent to the agent.
Unfixed, the box stays closed and nothing is saved. This case also held B's drafts back by a
second. History 9100100 met the start of it at ordinary speed: its two undos were 0.3 s apart,
and Edit then opened on both texts, one after the other.

Cause: `undone` holds one undo's words. The joined draft holds the other undo's, or both, so
the two are never equal and the draft counts as typed.

Smallest rule: _a draft joined from words that were all undone is undone._ Where both texts
equal their own `undone`, the joined text becomes the new `undone`.

### Not counted as faults

- **Undone words replaced by new typing** (30 and 23 histories). Someone saves, an undo takes
  it back, and then someone presses Edit and types. Edit opens on what stands, as
  `lf-draft.ts` says it should, and the first letter typed replaces the undone words in the
  draft. Of the 30, only the other device had undone anything in 20, only the device that
  typed the words in 3, and both in 7 (of the 23: 14, 5 and 4). By hand (`undone_elsewhere_then_typed`) both versions do it.
  The maintainer may want to look at this one: afterwards the words are only in the log, and
  the person who typed them may not know of the undo. Keeping them would take a second draft,
  or Edit saying that undone words wait.
- **Two saves of one paragraph** and **an agent's version arriving as the letter is saved**:
  existing behavior of saves that cross, with no undo needed. Neither was looked into further.
- The player's own mistakes: an early form of `letters.py` stopped where Escape closed a box
  that another device's words had just come into. Edit opens on those words again, as
  `shared-drafts.spec.ts` asserts, so it now passes them by, and all 624 were played since.

### The rules, tried

The rules for 1, and for 2 and 3, were tried together on a scratch copy of the letter, about
ten changed lines, which isn't pushed. All eight hand-made cases tried then saved what the box
showed: `original`, `same_in_open_editor`, `same_retyped_offline`, `part_of_undone_offline`,
`shorter_than_undone`, `two_paragraphs_slow_drafts`, `two_paragraphs_idle` and
`two_saves_ago_other_typing`. No test suite and no random history was run on it. The rule for
4 wasn't tried.

## D. The cases asked about, on the fixed version

| case                                                                                 | what the person sees                                                                                                       | typed words that can't be found again           |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| the undone words typed again after the undo, on one device, with or without a reload | Save saves them                                                                                                            | none                                            |
| the same, typed offline after hearing of the undo                                    | Save saves them                                                                                                            | none                                            |
| the same, typed offline before hearing of the undo                                   | Save closes the box and says nothing (fault 3)                                                                             | in Resume writing until the next typing in Edit |
| undo of a save made two saves ago, the second going on from the first                | Resume writing gives back everything                                                                                       | none                                            |
| the same, the second written over the first                                          | Resume writing gives back only the second save                                                                             | the first save's words, on both versions        |
| undo as the other device is offline with other words typed                           | the box shows both texts, and Save saves both                                                                              | none                                            |
| undo as the other device is offline with part of the undone words                    | Save closes the box and says nothing (fault 3)                                                                             | the cut the person made                         |
| undo made offline, as the other device types on                                      | one paragraph: Save saves everything. Two weren't tried offline; online, an open box nobody has typed in yet meets fault 1 | none; under fault 1, the undone paragraph       |
| undo, Resume writing, Save, undo, Resume writing, Save, with or without reloads      | each step does what it says                                                                                                | none                                            |
| the same across two devices                                                          | Resume writing works only in a browser that wrote or undid the letter; elsewhere it does nothing                           | none; the first browser has them                |
| two tabs of one browser, typing on after the other tab's undo                        | Save saves everything                                                                                                      | none                                            |
| two tabs, nothing typed after it                                                     | Save closes the box and says nothing (fault 2)                                                                             | none; Resume writing has them                   |

## What wasn't run

- Leaf's own test suites, on any version.
- Real devices, on-screen keyboards, or two people typing within the same second.
- The whole set of hand-made cases in Firefox and WebKit: only the four named for faults 1 to
  3 (`two_paragraphs_idle`, `same_in_open_editor`, `same_retyped_offline`,
  `part_of_undone_offline`).
- More than one extra replay per stopped history and version, or shrinking beyond 90 seconds
  each. Twelve of the 46 cut histories held when played once more.
- A history that shows faults 2 or 3: random play met neither on the fixed version. They come
  from reading the rule and playing it by hand.

## Playing it again

```sh
git fetch origin claude/task-399v7g
git worktree add --detach ../leaf-player e9d8e696157ac6b2c53de30f55cffdbad8921251
for c in 9220f7d98e89889011cf79332d830cacba70cd68 f53fcbf01b116ebafce9b33e7c28d8f7365c6b95; do
  mkdir -p ../leaf-$c && git archive $c | tar -x -C ../leaf-$c
done
export PLAYER="$PWD/../leaf-player/dev/history_fuzz"
run() { uv run --frozen --project ../leaf-player python "$@"; }
new=../leaf-9220f7d98e89889011cf79332d830cacba70cd68

run audit/letter-undone/hand.py $new two_paragraphs_idle
run audit/letter-undone/letters.py --leaf $new,$new --replay audit/letter-undone/histories/9100387.json --times 5
run audit/letter-undone/letters.py --leaf $new,$new --histories 624 --seed 9100000 --jobs 2 --out out
```

It needs Bun 1.5 or later and the player's browsers (`leaf-dev setup` in its folder). The
runs above gave `--leaf` a second copy of each tree with one more line in `defaults.css`,
which stands for a later Leaf, as `mixed.sh` does.

The cut histories are in `histories/`, one per stopped seed. Two were played five times on
each version after cutting: 9100387, the fixed fault, stopped 0 of 5 fixed and 4 of 5
unfixed; 9100150, words replaced after another device's undo, stopped 4 of 5 and 3 of 5.
"First, again" is the first run and one replay of the uncut history.

| seed    | fixed: first, again | unfixed: first, again | steps  | cut one still stops |
| ------- | ------------------- | --------------------- | ------ | ------------------- |
| 9100037 | held, held          | stopped, stopped      | 6 to 6 | yes                 |
| 9100038 | stopped, stopped    | stopped, stopped      | 5 to 4 | yes                 |
| 9100052 | stopped, stopped    | held, stopped         | 8 to 6 | no                  |
| 9100061 | held, held          | stopped, stopped      | 6 to 3 | yes                 |
| 9100099 | held, held          | stopped, held         | 6 to 6 | no                  |
| 9100100 | stopped, stopped    | held, held            | 5 to 4 | no                  |
| 9100105 | held, held          | stopped, held         | 4 to 4 | no                  |
| 9100141 | stopped, stopped    | stopped, stopped      | 5 to 3 | yes                 |
| 9100142 | stopped, stopped    | stopped, stopped      | 7 to 6 | yes                 |
| 9100150 | stopped, stopped    | stopped, stopped      | 8 to 2 | yes                 |
| 9100172 | stopped, held       | held, stopped         | 6 to 6 | no                  |
| 9100179 | stopped, stopped    | held, held            | 5 to 3 | yes                 |
| 9100188 | stopped, stopped    | stopped, stopped      | 7 to 7 | yes                 |
| 9100194 | stopped, stopped    | stopped, stopped      | 8 to 4 | yes                 |
| 9100200 | held, held          | stopped, held         | 3 to 3 | yes                 |
| 9100212 | stopped, stopped    | stopped, stopped      | 6 to 2 | yes                 |
| 9100226 | stopped, stopped    | stopped, stopped      | 7 to 5 | no                  |
| 9100250 | stopped, stopped    | stopped, stopped      | 7 to 6 | yes                 |
| 9100254 | stopped, stopped    | stopped, stopped      | 6 to 5 | yes                 |
| 9100259 | stopped, held       | held, held            | 7 to 6 | no                  |
| 9100285 | stopped, stopped    | stopped, stopped      | 6 to 2 | yes                 |
| 9100288 | stopped, held       | held, held            | 3 to 3 | yes                 |
| 9100305 | stopped, stopped    | stopped, stopped      | 7 to 5 | yes                 |
| 9100312 | held, held          | stopped, stopped      | 5 to 3 | yes                 |
| 9100317 | stopped, stopped    | stopped, stopped      | 8 to 8 | no                  |
| 9100339 | held, held          | stopped, held         | 8 to 6 | yes                 |
| 9100353 | stopped, stopped    | stopped, held         | 5 to 3 | yes                 |
| 9100357 | stopped, stopped    | stopped, stopped      | 8 to 6 | yes                 |
| 9100387 | held, held          | stopped, stopped      | 3 to 2 | yes                 |
| 9100405 | stopped, stopped    | stopped, held         | 8 to 8 | yes                 |
| 9100407 | held, held          | stopped, stopped      | 3 to 2 | no                  |
| 9100410 | stopped, held       | held, stopped         | 8 to 8 | yes                 |
| 9100454 | held, held          | stopped, stopped      | 3 to 3 | no                  |
| 9100470 | stopped, stopped    | held, held            | 6 to 6 | yes                 |
| 9100477 | stopped, held       | held, held            | 6 to 3 | yes                 |
| 9100479 | stopped, stopped    | stopped, stopped      | 7 to 5 | yes                 |
| 9100481 | stopped, stopped    | stopped, stopped      | 7 to 3 | yes                 |
| 9100500 | held, held          | stopped, stopped      | 2 to 2 | yes                 |
| 9100505 | held, held          | stopped, stopped      | 3 to 2 | no                  |
| 9100525 | stopped, stopped    | stopped, stopped      | 6 to 3 | yes                 |
| 9100537 | stopped, stopped    | stopped, stopped      | 6 to 6 | yes                 |
| 9100557 | held, held          | stopped, held         | 7 to 7 | no                  |
| 9100559 | stopped, held       | stopped, stopped      | 4 to 2 | yes                 |
| 9100575 | stopped, stopped    | stopped, stopped      | 8 to 6 | yes                 |
| 9100606 | stopped, stopped    | stopped, stopped      | 4 to 2 | yes                 |
| 9100622 | stopped, held       | stopped, stopped      | 7 to 6 | yes                 |
