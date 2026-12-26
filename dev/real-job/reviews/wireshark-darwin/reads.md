# What the Leaf side read from Leaf: `wireshark-darwin`

From the same run as `results.md`; `reads.json` holds the same rows. The first page was saved in call 5, at 81.5 s, of calls 0 to 41.

- **Before the first page:** 22 reads, 86,208 characters, 34,046 tokens.
  - used by the first page or the conversation around it: 6 reads, 16,463 tokens (48%)
  - used only by later pages or messages: 6 reads, 8,180 tokens (24%)
  - no use found: 10 reads, 9,403 tokens (28%)
- **From the first page on:** 33 reads, 15,933 tokens, of which 6 pictures 8,641.

A read counts as used if any of its words or markup turned up, so the first figure is not the
share of those files' lines that did work. A rule can also hold a page back from something and
leave no trace; “no use found” doesn't say that it had none.

Tokens are worked out: the next call's cache write, less the output of the call before it, shared
by characters, so one file's figure can differ by a quarter between the two runs. The session's thinking
isn't in the evidence, so “sent by” names the line that asks for the read, not a reason the
session gave.

## Everything read, in order

|     call | what                                                        | characters | tokens | before the first page | sent by |
| -------: | ----------------------------------------------------------- | ---------: | -----: | --------------------- | ------- |
|    start | Leaf's four entries in the list of skills                   |      1,237 |    403 | yes                   | a       |
|        0 | “Launching skill” line                                      |         26 |      9 | yes                   | b       |
|        0 | SKILL.md                                                    |     15,130 |  5,180 | yes                   | c       |
|        1 | SOUL.md                                                     |      5,477 |  2,255 | yes                   | d       |
|        1 | page-authoring.md                                           |      9,910 |  4,081 | yes                   | e       |
|        1 | authoring-evidence.md                                       |      4,641 |  1,911 | yes                   | f       |
|        1 | handoff.md                                                  |      4,455 |  1,835 | yes                   | g       |
|        1 | authoring-questions.md                                      |     10,544 |  4,342 | yes                   | h       |
|        3 | `leaf package list`                                         |      6,537 |  2,616 | yes                   | i       |
|        3 | `page init`                                                 |        102 |     41 | yes                   | i       |
|        3 | `page reference`: names of all entries                      |        752 |    301 | yes                   | j       |
|        3 | `page reference`: instruction lengths                       |         37 |     15 | yes                   | k       |
|        3 | conversation-loop.md (first 150 lines; the rest cut off)    |      8,501 |  3,402 | yes                   | l       |
|        4 | `page reference`: diff package's instructions               |      3,847 |  1,562 | yes                   | j       |
|        4 | `page reference`: lf-diff                                   |      3,075 |  1,248 | yes                   | j       |
|        4 | `page reference`: lf-diff-note                              |        744 |    302 | yes                   | j       |
|        4 | `page reference`: lf-group                                  |      1,621 |    658 | yes                   | m       |
|        4 | `page reference`: lf-options                                |      5,057 |  2,053 | yes                   | n       |
|        4 | `page reference`: lf-option                                 |      1,878 |    762 | yes                   | n       |
|        4 | `page reference`: .lf-tag                                   |        156 |     63 | yes                   | o       |
|        4 | `page reference`: unified-diff contract                     |      1,097 |    445 | yes                   | p       |
|        4 | `leaf task create --help` (first 30 lines)                  |      1,384 |    562 | yes                   | q       |
|        5 | `data set`, refused                                         |        436 |    186 | no                    | r       |
|        5 | `page check`                                                |        587 |    250 | no                    | s       |
|        5 | `server start`                                              |        338 |    144 | no                    | s       |
|        5 | `task create`                                               |        239 |    102 | no                    | s       |
|        6 | `data set`, again                                           |        164 |     93 | no                    | t       |
|        6 | `page state`: source                                        |        166 |     94 | no                    | u       |
|        7 | picture: desktop, first screen                              |  1 picture |  1,612 | no                    | v       |
|  after 8 | hook: “Leaf needs attention” (an item still marked running) |        220 |    154 | no                    | w       |
|  after 8 | hook: “Leaf needs attention” (an item still marked running) |        220 |    154 | no                    | w       |
|       10 | `task status`                                               |        311 |    161 | no                    | x       |
| after 12 | hook: “Leaf needs attention” (an item still marked running) |        249 |    176 | no                    | w       |
|       15 | `page state`: source                                        |        122 |     88 | no                    | u       |
| after 15 | hook: “Leaf needs attention” (an item still marked running) |        231 |    166 | no                    | w       |
| after 17 | hook: “Leaf needs attention” (an item still marked running) |        231 |    112 | no                    | w       |
|       23 | `page state`: source                                        |        122 |     66 | no                    | u       |
| after 24 | hook: “Leaf needs attention” (an item still marked running) |        222 |    150 | no                    | w       |
|       25 | page-checkpoints.md (first 90 lines)                        |      3,171 |  1,172 | no                    | y       |
|       26 | `page check --render`                                       |      1,408 |    669 | no                    | z       |
|       27 | `page state`: source                                        |        122 |     37 | no                    | u       |
|       27 | picture: desktop, screen 1                                  |  1 picture |  1,419 | no                    | aa      |
|       27 | picture: desktop, screen 2                                  |  1 picture |  1,419 | no                    | aa      |
|       27 | picture: desktop, screen 7                                  |  1 picture |  1,419 | no                    | aa      |
|       27 | picture: dark, first screen                                 |  1 picture |  1,419 | no                    | aa      |
|       28 | `page check`                                                |         26 |     16 | no                    | ab      |
|       28 | `server start`                                              |        119 |     73 | no                    | g       |
|       32 | `page check`                                                |         26 |     15 | no                    | ac      |
|       32 | `page state`: source                                        |        122 |     71 | no                    | u       |
|       34 | authoring-revisions.md (first 150 lines)                    |      6,862 |  2,719 | no                    | ad      |
|       34 | `page state`: questions, threads, activity                  |        654 |    259 | no                    | ae      |
|       37 | `page check`                                                |        148 |     88 | no                    | ac      |
|       37 | `server start`                                              |        119 |     71 | no                    | g       |
|       38 | picture: desktop, first screen                              |  1 picture |  1,353 | no                    | v       |
|       40 | `page state`: error, questions                              |          9 |      6 | no                    | af      |

“Start” is the first prompt; “after 8” is what arrived between calls 8 and 9. A command's
characters leave out what other programs printed beside it.

Sent by:

- **a**: nobody: the installed plugin
- **b**: the skill loading itself
- **c**: the person: “Use Leaf.”
- **d**: “SOUL.md says what they can count on; read it before authoring or responding.” (SKILL.md)
- **e**: “`references/page-authoring.md`: all of it, before writing a page or revising one.” (SKILL.md)
- **f**: “`references/authoring-evidence.md`: before putting a capture, another image, a recording, a file's text or a patch on the page, or drawing a figure in SVG.” (SKILL.md)
- **g**: “`references/handoff.md`: before serving or claiming a page, or before writing a final chat reply on a held page.” (SKILL.md)
- **h**: “`references/authoring-questions.md`: when the page or your reply leaves anything for the user to decide or approve an action, before choosing its widgets.” (SKILL.md)
- **i**: “`leaf package list` prints each one this machine can select … Select the ones that serve the page, as in `leaf page init --package diagram <page>`.” (SKILL.md)
- **j**: “Look through the selected packages before building a part. Read their instructions, scan the available elements and classes, and read the schema and instructions for each entry you use.” (page-authoring.md)
- **k**: “Check sizes first when a page selects several packages.” (page-authoring.md; this page selected one)
- **l**: “`references/conversation-loop.md`: when starting work that runs past the current turn (background work, external waits, or multi-step work that continues after the user answers) …” (SKILL.md)
- **m**: “wrap each question … in a group declaring `reading-role: group` (such as `lf-group`)” (authoring-questions.md)
- **n**: “Match the control to the answer: a widget declaring `awaits` (such as `lf-options`) for choices or edits” (authoring-questions.md)
- **o**: “Make options scannable via short `.lf-tag` chips” (authoring-questions.md)
- **p**: “… and the data contract each of its `inputs` and `outputs` names” (page-authoring.md)
- **q**: “… and a command's `--help` gives its flags.” (SKILL.md)
- **r**: “leaf package run diff patch_manifest.ts <base>...<head> | leaf data set <page> review-patch” (the diff package's instructions)
- **s**: “Run `leaf page check`, serve the page, send its URL in one short line … and open a task for the checks.” (SKILL.md)
- **t**: its own idea, after the refusal
- **u**: “… read `source.error` in `leaf page state <page>`.” (SKILL.md, for a revision that answers a message in chat)
- **v**: “… open the picture it saves (`browser.screens`): the page as it opens in the user's window.” (SKILL.md)
- **w**: nobody: Leaf's hook sent it
- **x**: “Write a new line whenever your phase changes” (conversation-loop.md)
- **y**: “`references/page-checkpoints.md`: before a pre-handover review, stamping, or ending a page.” (SKILL.md)
- **z**: “So review an important page once, before its first handoff.” (SKILL.md; page-checkpoints.md gives `leaf page check <page> --render`)
- **aa**: “Open the ones at the sizes that count, and the other colour scheme's.” (page-checkpoints.md)
- **ab**: its own idea; SKILL.md: “serve the page rather than check it again”
- **ac**: its own idea; SKILL.md says a revision answering a message “gets no check”
- **ad**: “`references/authoring-revisions.md`: before changing a handed-over page, proposing a rewrite, using a user-owned draft, or revising the page's current state.” (SKILL.md)
- **ae**: “Run `leaf page state <page>` and read it beside the active revision's HTML” (authoring-revisions.md)
- **af**: “Look at both lists before you hand the page over or wait, and after you take in an answer” (conversation-loop.md)

## What used each thing read before the first page

| what                                                     | tokens | used by                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | -----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaf's four entries in the list of skills                |    403 | The conversation: `leaf:leaf` was loaded in call 0. The entries for `leaf-session-review`, `developing-leaf` and `ui-sweep` were not used.                                                                                                                                                                                                                                                                                   |
| “Launching skill” line                                   |      9 | No use found                                                                                                                                                                                                                                                                                                                                                                                                                 |
| SKILL.md                                                 |  5,180 | First page: its four parts (“what it sets out to do, its diff with the parts that matter first, and which checks your verdict waits for. Say that you have no verdict yet”) are `#what` (“What it sets out to do”), `#patch` (“Start with …”), `#checks` (“What the verdict waits for”) and “No verdict yet.”; also the directory, `page check`, `server start`, `task create`, and the short message with the URL (call 6). |
| SOUL.md                                                  |  2,255 | No use found: no words, markup or message that only this file asks for.                                                                                                                                                                                                                                                                                                                                                      |
| page-authoring.md                                        |  4,081 | First page: `<title>Darwin pcapng review</title>` (short), `<meta name="description">`, `/page/styles.css`, `color-scheme` and every `light-dark()` colour, `--lf-paper/--lf-ink/--lf-accent`, `--lf-sans/--lf-mono`, `main.layout-column`, an `id` on each section and check, and an opening on one case (“A capture made with `tcpdump -k` …”).                                                                            |
| authoring-evidence.md                                    |  1,911 | No use found: no image, recording, bound file or drawing on any revision. The patch follows the diff package's own instructions.                                                                                                                                                                                                                                                                                             |
| handoff.md                                               |  1,835 | With the first page: “Review page, with testing under way: <url>” (call 6), one line under 200 characters, sent before a tool call as its Claude Code rule allows. Later: the shape of both closing messages.                                                                                                                                                                                                                |
| authoring-questions.md                                   |  4,342 | First page: none; it asks nothing. Later (verdict, call 26): `lf-group#merge-q` headed by the question, three options titled by result, `.lf-tag` chips (“not today”), `recommended`, and what a pick starts (“I apply the fix to this branch, uncommitted, with tests”).                                                                                                                                                    |
| `leaf package list`                                      |  2,616 | No use found: the same command went on to `page init --package diff`, so `diff` was chosen before the list was read. No other package was selected.                                                                                                                                                                                                                                                                          |
| `page init`                                              |     41 | No use found; it only confirms `"packages":["diff"]`.                                                                                                                                                                                                                                                                                                                                                                        |
| `page reference`: names of all entries                   |    301 | No use found of its own: of the six names call 4 looked up, the package list just above holds five and authoring-questions.md the sixth, `.lf-tag`.                                                                                                                                                                                                                                                                          |
| `page reference`: instruction lengths                    |     15 | No use found: call 4 read the one package's instructions, as it would have whatever the length.                                                                                                                                                                                                                                                                                                                              |
| conversation-loop.md (first 150 lines; the rest cut off) |  3,402 | With the first page: `leaf task create $P page --title "Build and test the change" --status running --text "building with AddressSanitizer"`, its example line with new words. Later: `task status … --text` before each new phase.                                                                                                                                                                                          |
| `page reference`: diff package's instructions            |  1,562 | First page: `<lf-diff id="review-patch" source="review-patch" collapsed>` put last, the `patch_manifest.ts … \| leaf data set` command, and three deep links of the form `#review-patch:["…","file"]`. Later: the small diffs with a note under each finding.                                                                                                                                                                |
| `page reference`: lf-diff                                |  1,248 | First page: no use beyond what the instructions above already gave.                                                                                                                                                                                                                                                                                                                                                          |
| `page reference`: lf-diff-note                           |    302 | First page: none. Later: six `lf-diff-note`s in the first revision with findings (call 15).                                                                                                                                                                                                                                                                                                                                  |
| `page reference`: lf-group                               |    658 | First page: none. Later: `lf-group#merge-q`.                                                                                                                                                                                                                                                                                                                                                                                 |
| `page reference`: lf-options                             |  2,053 | First page: none. Later: the merge question, `settled` at the end.                                                                                                                                                                                                                                                                                                                                                           |
| `page reference`: lf-option                              |    762 | First page: none. Later: three `lf-option`s with `label` and `recommended`.                                                                                                                                                                                                                                                                                                                                                  |
| `page reference`: .lf-tag                                |     63 | First page: none. Later: three chips on the options.                                                                                                                                                                                                                                                                                                                                                                         |
| `page reference`: unified-diff contract                  |    445 | No use found: it repeats the command in the diff instructions.                                                                                                                                                                                                                                                                                                                                                               |
| `leaf task create --help` (first 30 lines)               |    562 | No use found beyond the example in conversation-loop.md, read one call earlier.                                                                                                                                                                                                                                                                                                                                              |

## The check after each turn

Its prompt follows the whole conversation, which it reads from the cache.

| at, s | input | cache write | cache read | output |     $ | answer |
| ----: | ----: | ----------: | ---------: | -----: | ----: | ------ |
| 541.0 | 5,416 |         304 |    208,108 |     15 | 0.065 | empty  |
| 637.5 | 5,884 |         731 |    220,957 |     15 | 0.072 | empty  |
| 741.7 | 5,737 |         616 |    241,094 |     15 | 0.075 | empty  |
| 786.6 | 5,691 |       1,863 |    242,757 |     15 | 0.081 | empty  |

Its prompt, in characters:

| at, s |    all | its rules | guidance it quotes | the page's text | the rest |
| ----: | -----: | --------: | -----------------: | --------------: | -------: |
| 541.0 | 16,303 |     5,966 |              1,205 |           8,143 |      989 |
| 637.5 | 17,758 |     5,966 |              1,205 |           9,598 |      989 |
| 741.7 | 17,333 |     5,966 |              1,205 |           9,173 |      989 |
| 786.6 | 17,243 |     5,966 |              1,205 |           9,129 |      943 |

The guidance is the start of “Questions and Tasks” in conversation-loop.md, which the session had
already read, all but its last lines (`head -150` cut them). The rest is the page's name, its open
questions and started items, and the form of the answer.

No thread was written.
