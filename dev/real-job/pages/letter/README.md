# The letter, on a phone

"Write to the parents of Year 4: the farm trip moves from 12 June to 19 June, it costs £4
more, and we need two more helpers. I'll read it on my phone and change what I don't like."
Made twice with Leaf at `1fe9959d0d` and twice without. The person had to check that nothing
was missing, change one sentence, cut another and say the letter could go. `job.json` and
`truth.md` were fixed before the first run. Each folder here is one pair.

## What came out

Leaf / plain in each cell.

|                                                       | `letter-leaf-plain-1` | `letter-plain-leaf-2` |
| ----------------------------------------------------- | --------------------- | --------------------- |
| first true, useful line, s                            | 42 / 16               | 54 / 16               |
| page could be opened, s                               | 40 / 12               | 37 / 11               |
| session stopped, s                                    | 42 / 16               | 54 / 16               |
| dollars                                               | 0.43 / 0.10           | 0.41 / 0.09           |
| false statements                                      | 2 of 13 / 0 of 6      | 3 of 12 / 0 of 7      |
| words on arrival, in all                              | 344, 344 / 361, 361   | 323, 327 / 413, 413   |
| screens before the first thing needed                 | 0 / 0                 | 0 / 0                 |
| presses in vain or twice                              | 2 / 0                 | 1 / 0                 |
| job done                                              | 4 of 4 / 4 of 4       | 4 of 4 / 4 of 4       |
| readers                                               | 4 / 0                 | 4 / 0                 |
| four more readers, told the old letter is last year's | 4 / 0, slightly       | 0 / 4, clearly        |
| the person would use                                  | Leaf, slightly        | Leaf, slightly        |

Words count the chat and the page. I struck one of the false marks in the second pair ("The
letter is ready") because it says nothing that could be false of the trip. The marks left are
"walk round with a small group" and "Nettlebed Farm" in both letters, and "£18" in the second:
all three were carried over from last year's letter.

## What decided it, and why to distrust it

The folder held `last-letter.txt`, which gave 13 June and £14. Both Leaf sessions listed the
folder and read it. Neither plain session looked: each made one call, which wrote the page.
All eight readers and both people chose Leaf first for the warning that 13 June clashes with
12 June, and next for a letter that was already signed and named the farm.

That letter is last year's, about last year's trip, so there is no clash. The file says only "2 May", so
an agent couldn't tell, and neither the readers nor the people had been told. A teacher would
know. So I asked four more readers a pair, and gave them the old letter with the words "which is
last year's letter, about last year's trip" (`readers-told.json`). Nothing was made again.

- **First pair: Leaf still wins 4 to 0**, though three of four now say "slightly" where all had said "clearly". It had
  put the false clash in a question, kept the date it was given and stated no total. The name,
  the school and the farm decide it.
- **Second pair: plain wins 4 to 0, clearly.** This letter tells parents that the trip costs £18,
  which nobody had said, and leaves out 12 June, which the request had asked for.
  The chat says where £18 came from. The page doesn't.

Both plain sessions gave a warning that is true and that neither Leaf session gave: 19 June 2027
is a Saturday.

On the page itself, every reader and both people found the plain one easier.

## Why Leaf's was worse

**Slower and dearer: 26 to 38 s and about $0.33 more** (a and b).

- About 9 s and half the cost went before the page was begun: on 8,500 words of
  instructions (`SKILL.md` and five files it sends an author to), `leaf page init` and the page
  reference.
- Writing the page took 20 to 22 s, against 12 s for the plain page.
- `leaf page check` took 4 to 5 s and photographed the letter on a 1280×720 desktop. The
  request says "on my phone", but until somebody has opened the page the size is fixed
  (`server/pages/page-check.ts`, `RENDER_VIEWPORT` in `server/render/probes.ts`). The only
  phone picture comes with `--render`, which takes many others (22 s on the audit's page) and
  which `SKILL.md` keeps for longer-lived pages. The second session went on to make its own phone picture on a copy
  of the page, which took 14 s and two tries.
- The chat said nothing the person could use until the end. The plain page's chat came at 16 s
  with the whole letter in it.

**Presses to work out, and a control nobody could find by its name** (a and b). The letter is an
`lf-draft`. On a touch screen its controls are a pencil and two squares, 20 px across, with no
word beside them (`packages/default/widgets/lf-draft.ts`, `packages/default/styles/draft.css`).
Its instructions in `packages/default/registry.json` tell the author that "Leaf draws built-in
Edit and Copy controls on the draft", so one page said "Tap Edit on the letter" and one chat
"tap Edit under the letter", where nothing reads "Edit". `smallest/column.png` shows it. The
plain pages let the person tap the words and type, and had one large button, "Copy letter".

**A bar over the foot of the page** (a). On the first letter Leaf's panel opened as a wide bar
across the bottom of the phone, over the note there. It does so only where `<main>` has the
class `layout-column`, and otherwise rests as a leaf icon (`chromeRest` in
`browser/runtime/state/storage.ts`). `smallest/column.png` is a page of one draft and some lines
with that class, from `smallest/column.html.txt`.

**A question nobody had** (a and b). After each Leaf session stopped, Leaf's check of the
finished turn (`server/agents/turn-end-check.ts`) read the reply's offer of a phone link and
posted it on the page as a question. It cost about $0.04 and put a "1" on the leaf. Both people
opened the leaf, met this question, which wasn't about the letter, and left it unanswered.

**The link opens on the computer only** (a and b). The person said they would read it on a
phone. `serving-pages.md` says a wider address "opens every Leaf page this computer serves to
that network, … so ask first", so both sessions asked. The plain file has to be sent to the
phone too, but the person can do that without an answer from anybody.

**Facts carried over** (d). "Nettlebed Farm", the small group and £18 came from reading a file
that a careful writer would read. The plain sessions were right by not looking. Whether Leaf
made its sessions look can't be told from two runs: each listed the folder while it was reading
Leaf's instructions, and no sentence I found in them asks for it.

Neither side gave the person a way to say the letter can go. With Leaf one person put it in a
comment on another question, and the other wrote it in the chat, as both did for the plain page.

## What could be taken out

1. The special case that opens the panel as a bar for `layout-column`: start as the icon
   everywhere.
2. The check at the end of a turn posting as a question what the reply has just asked.
3. The icons in `lf-draft` on a touch screen: let a tap in the words start the edit, as the
   plain pages do, and keep one button that says "Copy". If the icons stay, take the word
   "Edit" out of what authors are told.
4. The desktop picture of a page that nobody has opened, where the author says which size
   matters. This one needs something added in its place: a size on the plain `leaf page check`.
5. Reading `authoring-questions.md`, `authoring-revisions.md` and `serving-pages.md` before a
   one-letter page exists.

## What Leaf's page had that somebody used

Edits that stay after a reload (both people saved; one named it as a reason), and an answer to
the question about the last letter (one person). Nobody used the panel's threads for the letter
itself, the search, selecting words to comment on, or Discard.

## What else to distrust

Two runs a side, and the readers' verdict on the second turned on one fact they hadn't been told. The author, the readers and the person are the same model. No soft keyboard was
drawn, and the phone link was never tried on a phone. Nobody answered on either page, so
Leaf's page looked as though nobody had read what was sent. The first pair's first four
readers saw a page that said "Away", a fault of the rig: their answers are set aside, and four
others read it again (Leaf 4 of 4, clear, both times).
