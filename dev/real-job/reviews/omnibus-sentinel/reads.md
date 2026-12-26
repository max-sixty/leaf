# What the Leaf side read from Leaf: `omnibus-sentinel`

From the same run as `results.md`; `reads.json` holds the same rows. The first page was saved in call 4, at 56.6 s, of calls 0 to 37.

- **Before the first page:** 19 reads, 91,012 characters, 32,226 tokens.
  - used by the first page or the conversation around it: 6 reads, 16,441 tokens (51%)
  - used only by later pages or messages: 7 reads, 11,087 tokens (34%)
  - no use found: 6 reads, 4,698 tokens (15%)
- **From the first page on:** 29 reads, 8,467 tokens, of which 2 pictures 3,022.

A read counts as used if any of its words or markup turned up, so the first figure is not the
share of those files' lines that did work. A rule can also hold a page back from something and
leave no trace; “no use found” doesn't say that it had none.

Tokens are worked out: the next call's cache write, less the output of the call before it, shared
by characters, so one file's figure can differ by a quarter between the two runs. The session's thinking
isn't in the evidence, so “sent by” names the line that asks for the read, not a reason the
session gave.

## Everything read, in order

|     call | what                                                                               | characters | tokens | before the first page | sent by |
| -------: | ---------------------------------------------------------------------------------- | ---------: | -----: | --------------------- | ------- |
|    start | Leaf's four entries in the list of skills                                          |      1,237 |    403 | yes                   | a       |
|        0 | “Launching skill” line                                                             |         26 |     10 | yes                   | b       |
|        0 | SKILL.md                                                                           |     15,130 |  5,686 | yes                   | c       |
|        1 | SOUL.md                                                                            |      5,477 |  1,831 | yes                   | d       |
|        1 | page-authoring.md                                                                  |      9,910 |  3,314 | yes                   | e       |
|        1 | authoring-questions.md                                                             |     10,545 |  3,526 | yes                   | f       |
|        1 | authoring-evidence.md                                                              |      4,641 |  1,552 | yes                   | g       |
|        1 | handoff.md                                                                         |      4,454 |  1,489 | yes                   | h       |
|        1 | conversation-loop.md                                                               |      9,837 |  3,289 | yes                   | i       |
|        1 | authoring-revisions.md                                                             |      6,862 |  2,294 | yes                   | j       |
|        1 | `leaf package list`                                                                |      6,536 |  2,185 | yes                   | k       |
|        2 | `page init`                                                                        |         97 |     39 | yes                   | k       |
|        2 | `page reference`: instruction lengths                                              |         39 |     16 | yes                   | l       |
|        2 | `page reference`: diff package's instructions                                      |      3,847 |  1,564 | yes                   | m       |
|        2 | `page reference`: lf-diff                                                          |      3,075 |  1,250 | yes                   | m       |
|        2 | `page reference`: lf-diff-note                                                     |        744 |    302 | yes                   | m       |
|        2 | `page reference`: lf-options                                                       |      5,057 |  2,055 | yes                   | n       |
|        2 | `page reference`: lf-option                                                        |      1,878 |    763 | yes                   | n       |
|        2 | `page reference`: lf-group                                                         |      1,620 |    658 | yes                   | o       |
|        4 | `data set`, refused                                                                |        436 |    192 | no                    | p       |
|        4 | `page check`                                                                       |        583 |    256 | no                    | q       |
|        4 | `server start`                                                                     |        333 |    147 | no                    | q       |
|        4 | `task create`                                                                      |        239 |    105 | no                    | q       |
|        5 | `data set`, again                                                                  |        164 |     73 | no                    | r       |
|        5 | `page state`: source                                                               |        139 |     62 | no                    | s       |
|  after 6 | hook: “Leaf needs attention” (an item still marked running)                        |        222 |    116 | no                    | t       |
|        8 | `page reference` (saved): start of lf-group's instructions                         |        100 |     43 | no                    | o       |
|       11 | `page check`                                                                       |        534 |    244 | no                    | u       |
|       11 | `page state`: source, lists                                                        |        293 |    134 | no                    | v       |
|       12 | picture: desktop, first screen                                                     |  1 picture |  1,564 | no                    | w       |
|       12 | `page check --render`                                                              |      1,136 |    380 | no                    | x       |
|       12 | `server start`                                                                     |        136 |     45 | no                    | h       |
|       24 | `page state`: source, questions, lists                                             |        607 |    295 | no                    | y       |
|       24 | `page check`                                                                       |        532 |    258 | no                    | z       |
|       24 | `page state`: source, questions                                                    |        137 |     67 | no                    | s       |
| after 25 | Leaf's message that woke the session                                               |        670 |    265 | no                    | aa      |
| after 25 | hook: the person's press on the page, with a render finding and how to handle each |      4,449 |  1,760 | no                    | t       |
| after 28 | hook: “Leaf needs attention” (an item still marked running)                        |        237 |    132 | no                    | t       |
| after 32 | hook: “Leaf needs attention” (an item still marked running)                        |        237 |    167 | no                    | t       |
|       33 | `data set`, twice                                                                  |        302 |    144 | no                    | p       |
|       33 | `page check`                                                                       |         26 |     12 | no                    | z       |
|       33 | `page state`: source, lists                                                        |        151 |     72 | no                    | v       |
|       34 | `page reference` (saved): `$restated`                                              |      1,201 |    374 | no                    | ab      |
|       34 | `page check`                                                                       |        114 |     36 | no                    | z       |
|       34 | `server start`                                                                     |        119 |     37 | no                    | h       |
|       34 | picture: desktop, first screen                                                     |  1 picture |  1,458 | no                    | w       |
|       36 | `page check`                                                                       |         26 |     13 | no                    | ac      |
|       36 | `page state`: error, lists                                                         |         33 |     16 | no                    | v       |

“Start” is the first prompt; “after 8” is what arrived between calls 8 and 9. A command's
characters leave out what other programs printed beside it.

Sent by:

- **a**: nobody: the installed plugin
- **b**: the skill loading itself
- **c**: the person: “Use Leaf.”
- **d**: “SOUL.md says what they can count on; read it before authoring or responding.” (SKILL.md)
- **e**: “`references/page-authoring.md`: all of it, before writing a page or revising one.” (SKILL.md)
- **f**: “`references/authoring-questions.md`: when the page or your reply leaves anything for the user to decide or approve an action, before choosing its widgets.” (SKILL.md)
- **g**: “`references/authoring-evidence.md`: before putting a capture, another image, a recording, a file's text or a patch on the page, or drawing a figure in SVG.” (SKILL.md)
- **h**: “`references/handoff.md`: before serving or claiming a page, or before writing a final chat reply on a held page.” (SKILL.md)
- **i**: “`references/conversation-loop.md`: when starting work that runs past the current turn (background work, external waits, or multi-step work that continues after the user answers) …” (SKILL.md)
- **j**: “`references/authoring-revisions.md`: before changing a handed-over page, proposing a rewrite, using a user-owned draft, or revising the page's current state.” (SKILL.md) Read before any page existed.
- **k**: “`leaf package list` prints each one this machine can select … Select the ones that serve the page, as in `leaf page init --package diagram <page>`.” (SKILL.md)
- **l**: “Check sizes first when a page selects several packages.” (page-authoring.md; this page selected one)
- **m**: “Look through the selected packages before building a part. Read their instructions, scan the available elements and classes, and read the schema and instructions for each entry you use.” (page-authoring.md)
- **n**: “Match the control to the answer: a widget declaring `awaits` (such as `lf-options`) for choices or edits” (authoring-questions.md)
- **o**: “wrap each question … in a group declaring `reading-role: group` (such as `lf-group`)” (authoring-questions.md)
- **p**: “leaf package run diff patch_manifest.ts <base>...<head> | leaf data set <page> review-patch” (the diff package's instructions)
- **q**: “Run `leaf page check`, serve the page, send its URL in one short line … and open a task for the checks.” (SKILL.md)
- **r**: its own idea, after the refusal
- **s**: “… read `source.error` in `leaf page state <page>`.” (SKILL.md, for a revision that answers a message in chat)
- **t**: nobody: Leaf's hook sent it
- **u**: “Before the first handoff, run `leaf page check <page>`, fix every failure …” (SKILL.md)
- **v**: “Look at both lists before you hand the page over or wait, and after you take in an answer” (conversation-loop.md)
- **w**: “… open the picture it saves (`browser.screens`): the page as it opens in the user's window.” (SKILL.md)
- **x**: “So review an important page once, before its first handoff.” (SKILL.md; page-checkpoints.md gives `leaf page check <page> --render`)
- **y**: “Look at both lists before you hand the page over or wait, and after you take in an answer” (conversation-loop.md) / authoring-revisions.md: “Run `leaf page state <page>` and read it …”
- **z**: its own idea; SKILL.md says a revision answering a message “gets no check”
- **aa**: nobody: Leaf sent it
- **ab**: “To ask again about a decision, follow the registry's `$restated`.” (authoring-revisions.md)
- **ac**: its own idea

## What used each thing read before the first page

| what                                          | tokens | used by                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | -----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaf's four entries in the list of skills     |    403 | The conversation: `leaf:leaf` was loaded in call 0. The entries for `leaf-session-review`, `developing-leaf` and `ui-sweep` were not used.                                                                                                                                                                                                                                                     |
| “Launching skill” line                        |     10 | No use found                                                                                                                                                                                                                                                                                                                                                                                   |
| SKILL.md                                      |  5,686 | First page: its four parts and their order (“what it sets out to do, its diff …, and which checks your verdict waits for. Say that you have no verdict yet”) are the header, `#checks`, “No verdict yet.” and `#patch`; also the page's directory, `page check`, `server start`, `task create`. Not followed: “send its URL in one short line” (the first URL came with the verdict, call 13). |
| SOUL.md                                       |  1,831 | No use found: no words, markup or message that only this file asks for.                                                                                                                                                                                                                                                                                                                        |
| page-authoring.md                             |  3,314 | First page: `<title>Sentinel master IP</title>` (short), `<meta name="description">`, `/page/styles.css`, `color-scheme` and every `light-dark()` colour, `--lf-paper/--lf-ink/--lf-accent`, `--lf-sans/--lf-mono`, `main.layout-column`, an `id` on each section and row, the link to issue 9989, and an opening on one case (“After a Redis failover, `gitlab-ctl reconfigure` rewrites …”). |
| authoring-questions.md                        |  3,526 | First page: none; it asks nothing. Later (verdict, call 11): `lf-group#merge-q` headed by the question, three options titled by result, `.lf-tag` chips (“not today”), `recommended`, and “I'll make it on this branch with specs and leave it uncommitted”.                                                                                                                                   |
| authoring-evidence.md                         |  1,552 | No use found: no image, recording, bound file or drawing on any revision. The patch follows the diff package's own instructions.                                                                                                                                                                                                                                                               |
| handoff.md                                    |  1,489 | First page: none of its own; `leaf server start` is also in SKILL.md. Its rule for the message with the URL was not used until call 13. Later: the shape of both closing messages (what is ready, what is the person's, what to know first).                                                                                                                                                   |
| conversation-loop.md                          |  3,289 | With the first page: `leaf task create $P page --title "Check the Sentinel change" --status running --text "running the specs and a real failover"`, its example line with new words. Later: `task status … --text`, and `work_lists` in `page state`.                                                                                                                                         |
| authoring-revisions.md                        |  2,294 | First page: none; there was nothing to revise. Later (call 26): the line “Under way: the port fix … The merge choice waits until it lands”, saved before the work, as it asks; and `restated` (call 34).                                                                                                                                                                                       |
| `leaf package list`                           |  2,185 | First page: the name `diff` in `page init --package diff`, one of 18 entries. No other package was selected.                                                                                                                                                                                                                                                                                   |
| `page init`                                   |     39 | No use found; it only confirms `"packages":["diff"]`.                                                                                                                                                                                                                                                                                                                                          |
| `page reference`: instruction lengths         |     16 | No use found: the same command printed the instructions whatever the length.                                                                                                                                                                                                                                                                                                                   |
| `page reference`: diff package's instructions |  1,564 | First page: `<lf-diff id="review-patch" source="review-patch">` and the `patch_manifest.ts … \| leaf data set` command, both copied, and the patch put last. Later: the small diffs with a note under findings, and `collapsed`.                                                                                                                                                               |
| `page reference`: lf-diff                     |  1,250 | First page: no use beyond what the instructions above already gave.                                                                                                                                                                                                                                                                                                                            |
| `page reference`: lf-diff-note                |    302 | First page: none. Later: two `lf-diff-note`s at the verdict.                                                                                                                                                                                                                                                                                                                                   |
| `page reference`: lf-options                  |  2,055 | First page: none. Later: `lf-options#merge`, `settled` at the end.                                                                                                                                                                                                                                                                                                                             |
| `page reference`: lf-option                   |    763 | First page: none. Later: three `lf-option`s with `label` and `recommended`.                                                                                                                                                                                                                                                                                                                    |
| `page reference`: lf-group                    |    658 | First page: none. Later: `lf-group#merge-q`.                                                                                                                                                                                                                                                                                                                                                   |

## The check after each turn

Its prompt follows the whole conversation, which it reads from the cache.

|  at, s | input | cache write | cache read | output |     $ | answer  |
| -----: | ----: | ----------: | ---------: | -----: | ----: | ------- |
|  486.7 | 4,339 |         346 |    133,841 |     15 | 0.046 | empty   |
|  814.2 | 5,219 |         908 |    183,541 |     15 | 0.062 | empty   |
| 1334.6 | 5,726 |         487 |    216,432 |     15 | 0.069 | empty   |
| 1381.5 | 5,647 |           0 |    219,187 |    454 | 0.076 | one ask |

Its prompt, in characters:

|  at, s |    all | its rules | guidance it quotes | the page's text | the rest |
| -----: | -----: | --------: | -----------------: | --------------: | -------: |
|  486.7 | 13,084 |     5,966 |              1,205 |           4,943 |      970 |
|  814.2 | 15,860 |     5,966 |              1,205 |           7,719 |      970 |
| 1334.6 | 17,372 |     5,966 |              1,205 |           9,216 |      985 |
| 1381.5 | 17,038 |     5,966 |              1,205 |           8,931 |      936 |

The guidance is the start of “Questions and Tasks” in conversation-loop.md, which the session had
already read. The rest is the page's name, its open questions and started items, and the form of the
answer.

One call then wrote a thread, at 1385.5 s: 2,752 tokens in, none from the cache, 386 out, $0.019.
Its prompt held 7,093 characters of rules for writing threads and 1,295 of the ask.
