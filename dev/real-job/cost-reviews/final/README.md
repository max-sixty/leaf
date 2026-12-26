# The final shorter guides, played twice

**Answer: the restored passage works. Both pages lead the question with one comparison of `main`, this branch and the fix, above the options, and each option holds only its own words. Against `main` 2's first page the readers split 2–2: both chose the first page, neither the second.** The full-path instruction didn't work: both sessions still used `cd` to go into the skill's folder.

|                                           | first play                                                           | second play                                                    |
| ----------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| One comparison above the options          | yes: a table with columns "main", "This branch", "With my repair"    | yes: a table with columns "main", "This branch", "Filter only" |
| Each option holds only its own words      | yes, one or two sentences each, no samples                           | yes, the same                                                  |
| Guides opened                             | `SKILL.md`, `SOUL.md`, `page-authoring.md`, `authoring-questions.md` | the same, and `authoring-comparisons.md`                       |
| By which path                             | `cd` to the skill's folder, then `references/…`                      | the same                                                       |
| Leaf's text before the first page         | 23,166 tokens                                                        | 25,394 tokens                                                  |
| `leaf page check`                         | once                                                                 | twice                                                          |
| False statements                          | none of 39 checked                                                   | none of 37 checked                                             |
| Two readers against `main` 2              | 2 for this page, both "barely" sure                                  | 2 for `main` 2, both "barely" sure                             |
| Cost, and time until the review was given | $0.87, 2 min 5 s                                                     | $0.82, 5 min 16 s                                              |

Earlier plays of this review read 21,316 and 22,307 tokens on `half`, and 31,575 and 33,421 on `main`.

**Why the second page lost.** Both readers wanted to see the output itself on the first screen.

- Its table says "Different names and types" in words, and the real fields come a screen later, below the options. `main` 2 shows the whole token both ways.
- The text asks for "one aligned comparison of the two results" but doesn't say to show the output rather than describe it. The first page's table did show some: `2` against "nothing, no error". If you change one thing, I'd add there: "in the output or picture itself, not a description of it". I haven't tried that wording.
- Both readers also missed an option to send the change back to the author, as they did last time. No version of the guides asks for one.
- Both doubted a fix called small that shows as +46 −42, which is mostly re-indentation.

**Why the first page won.** Both readers named the table and the options on one screen. They also liked that the page says issue #8155 went unread and might have asked for the new format.

**Paths**

- Both sessions ran `cd …/skills/leaf` and then read `references/…`, as all four earlier plays did. The instruction is in "Conditional references", but the list under it still gives relative paths, and so does every mention earlier in `SKILL.md`.
- It did no harm here: each command that touched the project went back to it first, or gave its full path.

**The second play lost over three minutes to one command.** It ran `leaf package run diff patch_manifest.ts` with no arguments, expecting it to read the working tree. With none, the script waits for a patch on its input, so it hung until the command's 200 s limit. The agent then stopped it and piped the patch in.

- The diff package's guide says so: "Given no arguments, the script reads a patch from elsewhere… on stdin". The script worked the same way in the `main` I measured, so this isn't from the shorter guides.
- It is also why `leaf page check` ran twice: the first ran at the end of the stuck command, and the agent ran it again.

**False statements.** A fresh session listed each review's factual claims, from the page and the chat, and another ran or read the code for each: all 76 are true. It couldn't open issue #8155, so it couldn't check the second page's calling it a bug report.

**What to distrust**

- Two plays, and two readers for each. All four said "barely" sure.
- Nobody sat at the page. I stopped each play 75 seconds after the agent went idle, so nothing here tests what happens after the first review.
- The payload is the whole of e7c393e, which also holds other changes since the `half` I played before. Differences from those plays aren't all down to the guides.

About $3.50 spent in all; the claim check is part estimate. The pages, chats, readers' answers, token lists and marked claims are in `dev/real-job/cost-reviews/final/` on `claude/task-ci03id`.

In `marks.json`, side A is the first play and B the second. In `answers/`, `half1` is the reader shown the new page first and `main1` the one shown `main` 2 first. The pages are `page-1/` and `page-2/`; the page they met is `../blind/pages/glab-main2-first/`.
