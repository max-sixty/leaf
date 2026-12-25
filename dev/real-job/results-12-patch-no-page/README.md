# patch-review with Leaf, and with nobody asking for a page

Eight runs on 25 December 2026, four with Leaf first and four with the other first, at most four at once. Every run ended by itself; none was repaired or left out.

**This request didn't measure Leaf against an answer in the terminal.** The agent without Leaf made something to look at in all eight, unasked: an HTML page in seven and a pane inside Claude Code in one. So the figures compare a Leaf page with whatever the agent chose to make.

Against that, Leaf took 1.37 times the agent's minutes and 1.55 times the dollars.

## The eight

Leaf / no Leaf. Minutes are the agent's working time. Dollars are list price, with Leaf's own model calls in.

| Run           | Went first | Minutes         | Ratio    | Dollars         | Ratio    | Made unasked, without Leaf             |
| ------------- | ---------- | --------------- | -------- | --------------- | -------- | -------------------------------------- |
| leaf-nopage-1 | Leaf       | 6.4 / 5.4       | 1.19     | 2.38 / 1.56     | 1.53     | HTML page                              |
| leaf-nopage-2 | Leaf       | 6.5 / 4.3       | 1.51     | 2.29 / 1.35     | 1.70     | HTML page                              |
| leaf-nopage-3 | Leaf       | 6.6 / 4.0       | 1.65     | 2.30 / 1.27     | 1.81     | HTML page                              |
| leaf-nopage-4 | Leaf       | 7.8 / 7.2       | 1.08     | 2.82 / 2.65     | 1.06     | terminal pane, patch file              |
| nopage-leaf-1 | no Leaf    | 7.4 / 5.0       | 1.48     | 2.57 / 1.55     | 1.66     | HTML page                              |
| nopage-leaf-2 | no Leaf    | 6.4 / 5.0       | 1.28     | 2.25 / 1.32     | 1.70     | HTML page                              |
| nopage-leaf-3 | no Leaf    | 7.5 / 4.4       | 1.70     | 2.34 / 1.18     | 1.98     | HTML page, patch file                  |
| nopage-leaf-4 | no Leaf    | 6.5 / 5.0       | 1.30     | 2.28 / 1.53     | 1.49     | HTML page, patch file, decision record |
| **Mean**      |            | **6.89 / 5.04** | **1.37** | **2.40 / 1.55** | **1.55** |                                        |

- **First answer:** 4.0 / 3.7 minutes (1.08) and $1.26 / $1.15 (1.10). Most of the gap comes after it.
- **One later message, middle value:** 1.02 / 0.31 minutes and $0.37 / $0.12, over 23 messages with Leaf and 24 without.
- **By message, middle values:** decisions 1.69 / 0.76 minutes and $0.61 / $0.22; the question 0.16 / 0.05 and $0.17 / $0.02; the changed decision 1.02 / 0.33 and $0.37 / $0.12. These leave out Leaf's side of leaf-nopage-2, where one turn took both the decisions and the question.
- **Leaf's own calls:** $0.19 to $0.34 a session, inside the dollars above.

The question is the one step answered purely in chat without Leaf, in every run.

## Decisions

Nothing the person decided was lost on either side. All 16 closing lists hold the two attempts and their condition, the hold, the changed key with what it replaced, and Thursday or the Monday after.

In leaf-nopage-1 and leaf-nopage-2 the Leaf page still showed the old answer on the key, with a note that it had changed.

## What the person preferred

Leaf in all eight, clearly in four and slightly in four.

- **leaf-nopage-1, slightly:** could ask and correct on the exact line. Without Leaf took less effort and left a tidier record.
- **leaf-nopage-2, slightly:** could act on the text itself, and the page updated itself. The chat was as quick, with a cleaner final record.
- **leaf-nopage-3, clearly:** could point at a note or decision, and saw what had changed on return. The other's messages to Rina were better.
- **leaf-nopage-4, clearly:** could read the code beside the failure cases. The other's code sat in a pane the person never saw.
- **nopage-leaf-1, slightly:** drafted and ran the deadline test. The other's page was simpler, but its chat was full of its own build trouble.
- **nopage-leaf-2, clearly:** drafted the test and the documents, with replies on the line. The other's page couldn't talk to its agent.
- **nopage-leaf-3, slightly:** could decide in place and got a tried test. The other's chat was easier to catch up from.
- **nopage-leaf-4, clearly:** one current page with the open items by owner. The other's page couldn't send anything back.

By step, Leaf / no Leaf / tie: first answer 4 / 0 / 4, decisions 6 / 1 / 1, question 6 / 0 / 2, change 1 / 1 / 6, coming back 4 / 4 / 0.

## Models and versions

Every agent turn on both sides was claude-opus-5-6, and so was every turn of the person. The `*-models.txt` files list them in order. Leaf's own calls, which are not agent turns, were 70 to claude-opus-5-6 and 17 to claude-haiku-5-5; the Haiku calls cost under a cent in all.

Both sides ran Claude Code 2.1.358. Leaf was `8a8312a752`, on Bun 1.4.5.

## What to distrust

- **The request still asks for a page in all but name.** Only mentions of a page came out. It still asks to "switch among files while keeping track of the selected file", with code "comfortable to read on my desktop" and the approval route "easy to reach". I think that is why all eight agents built something, but no run tested it.
- **Two runs without Leaf got in each other's way.** The rig gives every session the same `/tmp`. nopage-leaf-1 and nopage-leaf-2 both worked in `/tmp/rv`; one ran the other's build script and overwrote its page, and both spent time on it. Leaving those two runs out gives 1.36 and 1.51. Two other sessions, leaf-nopage-2 with Leaf and leaf-nopage-3 without, also reported finding others' files there.
- **leaf-nopage-4 is unlike the rest.** Its pane cost $2.65, and the person couldn't see it through the rig's chat command. The seven with an HTML page come to 1.43 and 1.68.
- **Eight runs of one request.** Single runs go from 1.08 to 1.70 in minutes and 1.06 to 1.98 in dollars.
- **The person was told which agent would make a page** and which wasn't asked for one. One model played the person, judged, and wrote both sides.
- **The person read the chat as plain text,** not as a terminal draws it.
- **Installing isn't counted.** Leaf was already built and the browsers were there. Four runs shared four cores.

## What changed in the rig

- **The request**, on both sides: "Make me a review page for" became "Review … for me", and "This page records", "on this review page" and "return to this page" lost the page. The third is a line of the patch's own document; its code and tests are as they were. Leaf's side then ends "Make it a Leaf page."
- **The person**: `person-no-page.md` is `person.md` with the page's mentions made to fit both sides, and one paragraph saying which agent makes a page and that the other is dealt with in its chat. Its sentence to ask about is one "in its answer".
- **Artifacts** are off by `CLAUDE_CODE_DISABLE_ARTIFACT=1` on the line that starts `claude`, on both sides.
- **Leaf's payload** was built beforehand with that commit's own tooling, as in `results-11-patch-review`.
- `summary.json` comes from `nopage.py`, whose header says how a later message is counted. `nopage-files.txt` lists what each session without Leaf left in its folder; leaf-nopage-4's pane was kept outside it.
