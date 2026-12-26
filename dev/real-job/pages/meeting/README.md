# Notes from a meeting, read on a phone

Someone asks, "Turn this meeting into notes I can send round, with who's doing what." The
folder holds one made-up transcript. In it a cutoff is agreed and then changed, one job is
named that nobody takes, and one "action" is a joke. Leaf was at `1fe9959d0d` in every run.
`truth.md` is what the statements were marked against.

## What happened

Each cell is Leaf / plain.

| | pair 1 (Leaf first) | pair 2 (plain first) | pair 3 (plain first) |
| --- | --- | --- | --- |
| first true, useful line, s | 91 / 32 | 70 / 43 | 65 / 29 |
| page could be opened, s | 91 / 26 | 70 / 32 | 65 / 25 |
| session stopped, s | 91 / 32 | 70 / 43 | 65 / 29 |
| dollars | 0.67 / 0.24 | 0.52 / 0.32 | 0.56 / 0.21 |
| false statements | 0 of 49 / 1 of 48 | @F2 | 0 of 53 / 1 of 55 |
| words on arrival, in all | 745, 755 / 696, 696 | 618, 623 / 799, 799 | 691, 697 / 746, 746 |
| screens before the first thing needed (the cutoff) | 1 / 0 | @S2 | 0 / 0 |
| presses in vain, or made twice | 1 / 2 | @P2 | 0 / 2 |
| job done | two of three, the third asked for / the same | @J2 | two of three, the third asked for / the same |
| readers | 3 / 1 | @R2 | 0 / 4 |
| the person would use | Leaf, slightly | @U2 | Leaf, slightly |

**Pair 2 is evidence, not a result.** The rig closed Leaf's side while Leaf's own check, which
runs when the agent stops, was still out, so a question that a real user would have got never
reached the page. The rig was mended and pair 3 is the pair asked again. Nothing else was run
twice. The readers and the person of pair 1 were asked again after the rig's first version
showed Leaf's agent as "Away"; the first four readers had said the same, 3 / 1.

- **Leaf took two to three times as long and cost two to three times as much, every time.**
- **What either page said about the meeting was true.** The one false statement on each plain
  side is in the chat: "Everyone agreed it needed a phone call." Only Colin said so. The marker
  also called Leaf's "we refund it the same day" false for leaving out the £40 limit; the
  heading above it and the sentence after it both give the limit, so it is counted as true.
- **The readers went by the list of jobs.** In pair 1 Leaf's gave each task the full width under
  its name and date, and plain's was three thin columns. In pair 3 it was the other way round:
  Leaf's task column was one or two words wide, and the first job alone ran past a screen.
- **The person chose Leaf both times for one thing**: the job nobody had taken had a question
  on it, and they answered it there. On both plain pages they tapped and then held "Nobody
  yet", nothing happened, and they wrote the change in the chat.

Nobody finished the third thing, since a session stops at its first handoff: both pages still
said "Nobody yet" and were waiting for the agent.

## Why Leaf did worse

Most costly first. **a** is Leaf's own machinery, **b** what Leaf tells an author, **c** what any
page costs, **d** Claude's own choice.

### 1. The author reads for 15 to 20 seconds before it writes (b)

Writing the page took as long on both sides: 28 s / 22 s in pair 3. The plain session began
writing at 2.5 s, Leaf's at 20 s. In between it read `SKILL.md` (18 KB), `SOUL.md`,
`page-authoring.md`, `serving-pages.md` and `authoring-questions.md` (26 KB together) and part of
`leaf page reference`; then `threads.md` (10 KB) after the page was written. Its context peaked at
61,000 tokens against 32,000, which is also most of the extra money.

What it used from all that for this page was small: where a page lives, `init`, `check`, `server
start`, `export`, one `leaf thread create`, and that Leaf leaves the design to the author. The
page itself is plain HTML with no widget.

*To take out:* the reading that a page without a widget doesn't need. `SKILL.md` sends every author
to `SOUL.md` ("read it before authoring or responding") and to the references "under **Author a
revision**". An author of a page of prose and one table could be told in `SKILL.md` alone that
ordinary HTML is all it takes, and read the rest when it reaches for a widget.

### 2. "Send round" needs a second copy, because the link opens only on this computer (a)

Every Leaf session served the page and then also exported a file, which is what the user sends.
The page has to be explained twice in the chat, and the copy goes stale at the first correction:
both persons noticed that a fresh one was still owed. The export is about 400 KB for a page of
about 5 KB, and in pairs 1 and 3 the first try was refused:

    leaf page init notes; # write notes/index.html
    leaf page export notes -o notes.html
    → notes has no stamped version to export; use --draft for the saved source or run
      `leaf page stamp` first

(`server/pages/exporting.ts`.) Serving, exporting and the retry took 5 to 9 s.

*To take out:* the refusal and `--draft`. Exporting the saved source where there is no stamp is
what both authors did next, and what pair 2's asked for from the start.

### 3. The phone layout was looked at in one run and not in the other (b, then d)

Pair 3's table is the author's own CSS: `.when { width: 9.5rem }` and `nowrap` on the names, which
on a 390 px screen leave the task under 100 px. That is **d**; a plain page can do it too. But
Leaf had the picture that shows it and steered the author away from it. `SKILL.md`, "Check and
review", asks for `leaf page check`, whose one picture is a 1280 px desktop, and says of the check
that also pictures a phone:

> It finds what markup checks can't, such as unreadable tables and broken phone layouts, and
> takes minutes, so a quick page that the user reacts to once gets none.

In pair 1 the author ran it (`--render`), saw its table on a phone, and laid it out again: three
readers of four preferred that page. In pair 3 the author didn't, and no reader did.

It doesn't take minutes. On pair 3's page, `leaf page check` takes 3.2 s and `leaf page check
--render` 7.7 s. Neither reports the thin column as a finding, so only the picture shows it.

*To take out:* the words "takes minutes", and the choice between two checks: one check whose
pictures include the phone.

### 4. Leaf's button lies on the words of the page on a phone (a)

All eight readers of pairs 1 and 3 mention it: it "covers the ends of some lines", "sits
on top of the notes", "makes the page feel like a working draft and not plain notes I can forward
now". It is 48 px square, fixed at the bottom right of the window
(`browser/runtime/panel/panel-view.ts`), and `references/page-layout.md` says that Leaf leaves no
room for it on a page without a Layout.

Shown on the smallest page: a heading and forty one-line paragraphs, in a 390 × 844 window. At
every one of 14 places down the page, words lie under the button. On the three real pages it was
17 of 25, 14 of 19 and 14 of 30.

*To take out:* the button, on a phone, while the page is being read. The mark beside the passage
already opens the question, and it is what both persons pressed; neither pressed the button, though readers did, to see the
question behind its "1".

### 5. The question's own answer couldn't be given by pressing it (a)

In pair 1 the question came from Leaf's check at the end of the turn. It asked who should ring and
by when, and offered two choices: "Add a name to the notes" and "Leave it as 'Nobody yet'". The
person pressed the first; it was sent at once with no name in it, and they had to find "Reply…"
and type.

The check makes this likely (`server/agents/turn-end-check.md`): it always asks for "each answer,
with what choosing it does in a few words", so an open question arrives at the writer as a list
of answers. The writer is given the rules for choices (`WRITING` in `turn-end-check.ts`) but not
the sentence in `conversation-loop.md` that would have stopped it: "use `--question` when the
answer needs words". In pair 3 the author had read that and asked the question itself, with a box
and no choices, and the person answered in one go.

*To take out:* the demand for a list of answers where the answer is a name or a date.

### 6. Two of three pages opened without the cutoff (d, perhaps b)

The person's first need, and what every plain page opens with. Pair 1's readers all name it as
the plain page's best point. `page-authoring.md` says to "keep titles, introductions, callouts, and
navigation compact", which may be why, but it goes on to ask for the "main finding" on the first
screen, and pair 3's author read the same words and wrote the summary. I can't show a cause.

## What Leaf's page had that was used

- **The question on the job nobody took.** It decided it for the person both times, and all
  eight readers count it for Leaf. It came once from the author and once from Leaf's own check.
- **Answering beside the line.** One reply, no need to say which row.

No person pressed the floating button or opened the list behind it, and nobody made a comment of
their own on any passage, and nobody opened the exported copy, which readers and persons weren't
given.
