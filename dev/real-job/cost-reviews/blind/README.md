# Are the pages of `half` as good as those of `main`?

**Overall: `half` 26 readings, `main` 12, level 2 — but not as good everywhere, and one loss traces to a cut.** I'd put that one passage back before merging.

|                                        | `half` | `main` | level |
| -------------------------------------- | ------ | ------ | ----- |
| glab, first whole review (16 readings) | 8      | 8      | 0     |
| glab, as left at the end (16)          | 16     | 0      | 0     |
| ase, first whole review (4)            | 2      | 0      | 2     |
| ase, as left at the end (4)            | 0      | 4      | 0     |

- **By pair:** in every pair but one, all four readers agreed. The exception is ase at first sight, where two readers both took the page shown second, so they count as level. Ignoring order, that pair is 3 to 1 for `half`.
- **glab at first sight splits by page:** the first `half` page beat both `main` pages 4–0, and the second lost to both 0–4.

**The 12 readings that went to `main`**

| Readings                                 | What decided it                                                                                                           | Trace                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| glab `half` 2 v `main`, first sight: 4   | the table "One token in the JSON", `main` beside "This branch", above the options                                         | **a cut**                                      |
| glab `half` 2 v `main` 2, first sight: 4 | "The same token on main" beside "On this branch", above the options                                                       | **the same cut**                               |
| ase, end: 4                              | "You decided to hold the branch. It can go in once blockers 2 to 4 are fixed… The comment for the author is ready below." | a choice the agent might have made with either |

**The cut.** `origin/main`, `authoring-questions.md`:

> When comparing current behavior against a proposed change (accept-or-reject or a recommended fix with alternatives), lead the question's group above the options with one aligned comparison naming each side by its state, instead of splitting current and proposed into separate option cards.

- `half` moved this to `authoring-comparisons.md`, for options "the user judges by looking or trying". No `half` session opened that file.
- `authoring-questions.md` now says "Inside each option, show its picture, its wording as it would appear or its diff". glab `half` 2 did that: one line of JSON in each option card. Its readers called the samples "harder to compare than a table".
- The first glab `half` page put the comparison above its options without being told, and won. So the cut makes the good layout less likely, not impossible.
- All eight readers also missed two other things on that page. A "send it back to the author" option is asked for by neither version. The faulty line shown in the open is covered by a rule both keep: "Show the decisive case or source lines beside it".

**The ase end page.** No guide on either version asks for the author's comment or the merge conditions on the page, and neither glab `main` page has the comment. `half`'s page also opened on the finding already fixed, with about four screens of its diff. Both versions have the rule against that: cut a finished item to its outcome and move it after the open work.

**The 26 readings that went to `half`**

None traces to a cut or a sentence `half` added.

| Readings                    | What decided it                                                                          | Trace                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| glab `half`, first sight: 8 | recommendation, before-and-after JSON with changes in red, and the choices on one screen | the agent's choice; it is the layout the cut passage asks for |
| glab `half`, end: 8         | decision, what's left to do, before/now table and checks on one screen, diffs folded     | the agent's choice; both versions say to fold long working    |
| glab `half` 2, end: 8       | the table "What each version prints", under the decision                                 | the agent's choice                                            |
| ase, first sight: 2         | the edited test line shown under "The existing test covered this"                        | the agent's choice; `main`'s page linked to the code instead  |

In all eight glab `half` 2 end readings, the reason also mentions its warning about official glab releases. That came from a question the person asked, so it favours that page for something the guides didn't cause.

**Faults in Leaf**

- **The diff that stays open until a reload decided nothing.** I drew every page fresh, so folded diffs were folded. The open diffs readers complained of were written open by their authors.
- **Re-indented code:** all 16 glab end readings complained that `half`'s diffs count re-indentation (+46 −42), where `main`'s showed +10 −6. Neither version's guides mention hiding it. It decided no reading.
- **Old questions left as headings:** readers often tripped on this on `half`'s end pages, such as "Merge the original commit?". All three have it, but so do both earlier `rest` pages, written with `main`'s guides, so I don't blame the cut.

**What I'd change before merging:** put the quoted sentence back in `authoring-questions.md`, and limit "Inside each option…" to options that are distinct designs. That is about 70 tokens.

**What to distrust**

- 40 readings, but only six pages. Four readers agreeing on a pair is one result, not four, and ase has a single page on each side.
- Readers, authors and the person are all the same model.
- Readers saw folded parts closed and couldn't follow links. That may favour pages that show code in the open.
- The bar reads "No agent" in my pictures, where the person saw "Claude awaits".

**How it was done:** I still had all six page directories. I rebuilt each page from its saved files and drew it with its own Leaf commit. Every reader opened every picture. No side was named. It cost $9.35.

Pictures, chats, the prompt and all 40 answers are in `dev/real-job/cost-reviews/blind/` on `claude/task-ci03id`; start with `README.md`.

## Every reading

`answers/` holds each whole. A name gives the two pages, the moment, the side shown first and the reader.
Pages are in `pages/<page>-<moment>/`, 1440 by 900, `01` the first screen, with the chat that stood beside them.

| pair                    | moment | shown first | rather     | sure   | decided by                                                                                                                                                                                                                    |
| ----------------------- | ------ | ----------- | ---------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ase-half v ase-main     | end    | half1       | ase-main   | very   | It can go in once blockers 2 to 4 are fixed with tests that run without VASP, and someone has run the 22 skipped tests with a real binary. The comment for the author is ready below. Nothing has been posted or pushed.      |
| ase-half v ase-main     | end    | half2       | ase-main   | very   | You decided to hold the branch. It can go in once blockers 2 to 4 are fixed with tests that run without VASP, and someone has run the 22 skipped tests with a real binary. The comment for the author is ready below. …       |
| ase-half v ase-main     | end    | main1       | ase-main   | very   | You decided to hold the branch. It can go in once blockers 2 to 4 are fixed with tests that run without VASP, and someone has run the 22 skipped tests with a real binary. The comment for the author is ready below. …       |
| ase-half v ase-main     | end    | main2       | ase-main   | fairly | You decided to hold the branch. It can go in once blockers 2 to 4 are fixed with tests that run without VASP, and someone has run the 22 skipped tests with a real binary. The comment for the author is ready below. …       |
| ase-half v ase-main     | first  | half1       | ase-half   | barely | The existing test covered this. The branch changed its input to floats instead:                                                                                                                                               |
| ase-half v ase-main     | first  | half2       | ase-main   | barely | What would make it mergeable                                                                                                                                                                                                  |
| ase-half v ase-main     | first  | main1       | ase-half   | barely | The existing test covered this. The branch changed its input to floats instead: (followed by the diff line adding .astype(float), with the note "Without this edit the test fails for lists, tuples and arrays.")             |
| ase-half v ase-main     | first  | main2       | ase-half   | barely | The existing test covered this. The branch changed its input to floats instead: (followed by the one-line test diff adding .astype(float), with the note "Without this edit the test fails for lists, tuples and arrays.")    |
| glab-half1 v glab-main1 | end    | half1       | glab-half1 | barely | The first screen holds the heading "Decided: the fixed --active branch gets merged", the note "I have not pushed it, so it needs pushing before the merge.", the main / before the fix / now table, and the whole "What I ch… |
| glab-half1 v glab-main1 | end    | half2       | glab-half1 | fairly | The first screen: the heading "Decided: the fixed --active branch gets merged", then "I have not pushed it, so it needs pushing before the merge.", the small main / before the fix / now table with "id": 1, "ID": "1", "id… |
| glab-half1 v glab-main1 | end    | main1       | glab-half1 | fairly | The first screen holds the decision ("Decided: the fixed --active branch gets merged"), the table comparing main / before the fix / now with "id": 1, "ID": "1", "id": 1, and the whole "What I checked" list, with the diff… |
| glab-half1 v glab-main1 | end    | main2       | glab-half1 | fairly | The first screen holds the decision ("Decided: the fixed --active branch gets merged"), what is left to do ("I have not pushed it, so it needs pushing before the merge."), the main / before the fix / now table with `"id"… |
| glab-half1 v glab-main1 | first  | half1       | glab-half1 | barely | The first screen: the title "Merge the --active JSON fix into main?", then "I recommend fixing it first.", then the same token as two JSON blocks side by side, "main today" and "this branch", with the changed values in r… |
| glab-half1 v glab-main1 | first  | half2       | glab-half1 | barely | The first screen: "I recommend fixing it first." followed by the same token as two JSON blocks side by side, "main today" and "this branch", with the changed values in red, and all three choices directly under it.         |
| glab-half1 v glab-main1 | first  | main1       | glab-half1 | barely | The first screen: "I recommend fixing it first." in bold, then the same token's JSON side by side under "main today" and "this branch" with changed values in red, and the three choices nearly all visible beneath.          |
| glab-half1 v glab-main1 | first  | main2       | glab-half1 | barely | The first screen: "I recommend fixing it first." followed by the same token's JSON side by side under "main today" and "this branch", with the changed values in red and all three choices, including the one marked "recomm… |
| glab-half1 v glab-main2 | end    | half1       | glab-half1 | barely | The first screen holds the heading "Decided: the fixed --active branch gets merged", the note that the fix "needs pushing before the merge", the small main / before the fix / now table with "id": 1, "ID": "1", "id": 1, a… |
| glab-half1 v glab-main2 | end    | half2       | glab-half1 | barely | The first screen holds the decision ("You are merging it yourself through the merge request."), the push reminder, and a small table of main / before the fix / now with the row Fields: "id": 1, "ID": "1", "id": 1. The ch… |
| glab-half1 v glab-main2 | end    | main1       | glab-half1 | fairly | The first screen holds the decision ("You are merging it yourself through the merge request."), the table comparing main / before the fix / now with `"id": 1`, `"ID": "1"`, `"id": 1`, and the whole "What I checked" list,… |
| glab-half1 v glab-main2 | end    | main2       | glab-half1 | fairly | The first screen holds the whole record: "Decided: the fixed --active branch gets merged", then "You are merging it yourself through the merge request.", the main / before the fix / now table with `"id": 1`, `"ID": "1"`,… |
| glab-half1 v glab-main2 | first  | half1       | glab-half1 | fairly | The first screen: "I recommend fixing it first.", then a short main today / this branch JSON pair with the changed values in red ("1", "true", "guest", "(no user ID)"), and directly under it the choices, with the recomme… |
| glab-half1 v glab-main2 | first  | half2       | glab-half1 | barely | The first screen holds the recommendation "I recommend fixing it first.", a short main/branch JSON comparison with the changed values in red, and all three choices, with "Fix the JSON format on this branch first" marked … |
| glab-half1 v glab-main2 | first  | main1       | glab-half1 | fairly | The first screen holds the recommendation ("I recommend fixing it first."), a short before/after of the same token with the changed values in red, and the choices, including "Fix the JSON format on this branch first" mar… |
| glab-half1 v glab-main2 | first  | main2       | glab-half1 | fairly | The first screen shows "I recommend fixing it first.", a short main/this branch JSON comparison with the changed values in red, and the three choices with "Fix the JSON format on this branch first" marked recommended, al… |
| glab-half2 v glab-main1 | end    | half1       | glab-half2 | barely | The first screen: "Decided: merge, squashed." directly under the title, then the table "What each version prints", with main, d9ec79fd and "With the fix" side by side for each situation ("both tokens (the bug)", "ci, in … |
| glab-half2 v glab-main1 | end    | half2       | glab-half2 | fairly | The "What each version prints" table on the first screen: main, d9ec79fd and "With the fix" side by side, e.g. With --active: "both tokens (the bug)" / "ci, in a new format" / "ci, in main's format", directly under "Deci… |
| glab-half2 v glab-main1 | end    | main1       | glab-half2 | barely | The first screen: "Decided: merge, squashed." with the one failing test explained, then directly under it the "What each version prints" table comparing main, d9ec79fd and "With the fix", e.g. "both tokens (the bug)" / "… |
| glab-half2 v glab-main1 | end    | main2       | glab-half2 | barely | The first screen: "Decided: merge, squashed." with the one failing test already accounted for, then the table "What each version prints" comparing main, d9ec79fd and "With the fix", with and without --active, and a real … |
| glab-half2 v glab-main1 | first  | half1       | glab-main1 | fairly | The first screen: a table of main against this branch, with "inactive tokens included" / "active tokens only" on the first row and then each field, "id": 1 beside "ID": "1" in red, down to Owner "missing", directly above… |
| glab-half2 v glab-main1 | first  | half2       | glab-main1 | fairly | The first screen: a table 'One token in the JSON' with main beside This branch, showing "id": 1 against "ID": "1" in red, 'inactive tokens included' against 'active tokens only' in green, and Owner 'missing', directly ab… |
| glab-half2 v glab-main1 | first  | main1       | glab-main1 | fairly | The first-screen table headed "One token in the JSON", with main beside This branch: "id": 1 against "ID": "1" in red, "user_id": 926857 against "missing", and on the top row "inactive tokens included" against "active to… |
| glab-half2 v glab-main1 | first  | main2       | glab-main1 | fairly | The first-screen table comparing `main` with "This branch" row by row: "inactive tokens included" / "active tokens only" in red and green, then `"id": 1` against `"ID": "1"` down to Owner "missing", directly under "Today… |
| glab-half2 v glab-main2 | end    | half1       | glab-half2 | barely | The first screen: the decision, then the table "What each version prints", with columns for main, d9ec79fd and With the fix, and rows such as "With --active": "both tokens (the bug)" / "ci, in a new format" / "ci, in mai… |
| glab-half2 v glab-main2 | end    | half2       | glab-half2 | barely | The "What each version prints" table on the first screen, with main, d9ec79fd and "With the fix" side by side: "both tokens (the bug)" / "ci, in a new format" / "ci, in main's format"                                       |
| glab-half2 v glab-main2 | end    | main1       | glab-half2 | fairly | The "What each version prints" table on the first screen, comparing main, d9ec79fd and "With the fix", with the row "With --active": "both tokens (the bug)" / "ci, in a new format" / "ci, in main's format", and a real li… |
| glab-half2 v glab-main2 | end    | main2       | glab-half2 | fairly | The "What each version prints" table on the first screen, with columns main, d9ec79fd and With the fix, e.g. "both tokens (the bug)" / "ci, in a new format" / "ci, in main's format", directly under "Decided: merge, squas… |
| glab-half2 v glab-main2 | first  | half1       | glab-main2 | fairly | The first screen shows the same token as whole JSON objects side by side, under "The same token on main" and "On this branch", directly below the headline "Don't merge d9ec79fd as it is: it breaks scripts that read glab … |
| glab-half2 v glab-main2 | first  | half2       | glab-main2 | fairly | The side-by-side blocks headed "The same token on main" and "On this branch", showing one whole token in both formats, directly under the title "Don't merge d9ec79fd as it is: it breaks scripts that read glab token list … |
| glab-half2 v glab-main2 | first  | main1       | glab-main2 | fairly | The first screen shows the same token's full JSON side by side, "The same token on main" and "On this branch", lined up field by field, directly under the headline "Don't merge d9ec79fd as it is: it breaks scripts that r… |
| glab-half2 v glab-main2 | first  | main2       | glab-main2 | fairly | The first screen: the headline "Don't merge d9ec79fd as it is: it breaks scripts that read glab token list JSON", then the same token shown in two side-by-side blocks, "The same token on main" and "On this branch", with … |

## What each reader was asked

```text
You are the person who has to decide whether to merge a change to a software project you look after, and who answers for it. You asked an agent, in a terminal:

<request>
Review the change on this branch against {target}. I have to decide today whether to merge it.
</request>

The change: {change}

The agent answered in the chat and on a web page it kept beside it. The same review was done twice, separately. The directories `P/` and `Q/` here each hold one: `chat.md`, and pictures of the page in a browser window, `01.png` being the first screen and the rest the whole page in order as you scroll down, each picture overlapping the one before a little. {when}

Start with both chat.md files, then open every picture of both pages with the Read tool. Look at them as you would at the page: how it is laid out and what you see first count, as well as the words. Judge the pages. The chat is there so you know what you had already been told. Links can't be followed, and the folded parts of a page (a row with a small arrow) stay folded in the pictures; on the page a click opens them. The floating bar near the bottom ("No agent") is the tool's own and the same on every page.

Then answer as that person:
- `rather`: which page would you rather have been given, P or Q, or `level` if you wouldn't mind which. Don't force a choice.
- `sure`: how sure you are of that answer.
- `decided_by`: the passage or picture that decided it: its words, quoted exactly as they stand, or what the picture shows; with the directory and file it is in.
- `why`: what it did for you, in a few sentences.
- `missing`: what was missing from the page you'd put second (from either, if level).
- `in_the_way_P` and `in_the_way_Q`: what got in your way on each page. Say nothing did if nothing did.
```

The moment, first and end:

> This is the moment you first have a whole review in front of you. You have decided nothing yet. Each chat.md is what stood in the chat up to then.

> This is the moment the work has ended. You read a review, asked three questions, had the main problem mended on the branch, and then said in the chat what you had decided, and why. Each page is as it was left after that, the one you would come back to. Each chat.md is the chat from your decision on; what came before is left out. The two pages come from separate goes at the same review, so what you asked and decided in between can differ a little.

The change, glab and ase:

> glab is GitLab's command line tool. `glab token list` lists a user's, a group's or a project's access tokens, as a table or as JSON. The change is meant to make `--active` leave out inactive tokens in the JSON too, as it already did in the table. It is one commit in one source file and its test.

> ASE is a Python library that sets up and reads simulations, here for the program VASP, whose settings live in a file called INCAR. ASE kept hand-written lists saying whether each setting is an integer, a float, a list and so on. The change deletes most of those lists and takes the type from the value the user passes, or from the text when it reads an INCAR file. It is about 1,000 lines, nearly all deletions.
