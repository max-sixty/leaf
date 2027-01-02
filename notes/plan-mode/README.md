# Leaf in Claude Code's plan mode

Two working prototypes, for the maintainer to choose from. Each was played twice on
January 2, 2027, in Claude Code 2.1.358 with Sonnet 5.6, beside today's Leaf and Claude
Code alone.

**I would build B**, which lets Claude write the plan's page while it plans. Then I
would add the one part of A that B lacks: sending the plan back from its page.

## What happens today

A person in plan mode asks for a plan on a Leaf page. Claude believes that plan mode
forbids the page, so it asks to leave plan mode in order to make it. The person has to
approve a plan, usually into auto mode, before they have seen the page or made a choice
on it. Only Claude's word then keeps it from changing the project. That happened in 2 of
2 plays with Leaf, and in 2 of 2 without it, where the page was an HTML file left in the
project.

## What Claude Code allows

Tried in 2.1.358, unless a source is named.

- **Hooks run as usual in plan mode**, and their input says `permission_mode: "plan"`.
  As Claude asks to leave, `PreToolUse` and then `PermissionRequest` run for
  `ExitPlanMode`, with the whole plan as `tool_input.plan`.
- **A `PermissionRequest` hook can answer that dialog.** The dialog stays usable while
  the hook waits, and the first answer wins. `deny` takes a message for Claude. `allow`
  closes the dialog only if it also returns `updatedInput`.
- **A skill may write a page outside the project while planning**, if Leaf adds a hook.
  `leaf page init` and `leaf server start` ran without a question. Writing `index.html`
  asked the person, and one of the dialog's answers also switches the session to
  accepting edits. A `PreToolUse` hook's `allow` has no effect on a write in plan mode,
  as [Claude Code's documentation](https://code.claude.com/docs/en/permissions) says. A
  `PermissionRequest` hook's `allow` worked.
- **Plannotator** hooks `PermissionRequest` for `ExitPlanMode`, as A does, with a
  timeout of four days. Claude goes on when the person approves, and otherwise gets
  their annotations. Since Claude Code 2.1.287, in an interactive terminal, it doesn't
  hold the dialog: Claude ends its turn, the decision arrives later as a message, and
  Claude then calls `ExitPlanMode` again with the approved text. This is from
  [its README](https://github.com/backnotprop/plannotator/blob/main/apps/hook/README.md),
  not tried here. Its README names no writing while Claude plans.

## The designs

### A. The plan opens as a page when Claude asks to leave plan mode

`hooks/scripts/plan-page.ts` draws the plan's Markdown as a page, opens it in the
browser, and asks **Approve the plan** or **Send it back** under it. Sending it back
gives Claude the comments made on the page, and the next plan replaces the page.

- **Asks of the person**: nothing new. They needn't mention Leaf, and the terminal's
  dialog still works.
- **Can't do**: Claude's questions before the plan still come in the terminal. The page
  is the plan's text, with no pictures or widgets. Approving on the page always starts
  in manual mode, and the terminal's choice of auto mode isn't there. After an answer in
  the terminal, the page goes on saying that Claude is waiting. It opens a page for
  every plan, wanted or not.
- **Code**: 118 lines of script and 11 of `hooks.json`.

### B. Claude writes the page while it plans

`hooks/scripts/plan-write.ts` allows one kind of write in plan mode: the `index.html` of
a page in Leaf's own pages directory. Nine lines in `SKILL.md` tell Claude to put the
plan and its choices there, and to ask to leave plan mode once they are settled. The
person approves in the terminal, as they do now.

- **Asks of the person**: to ask for Leaf, as today, and to go back to the terminal for
  the approval.
- **Can't do**: a comment made while the terminal's dialog is up waits until the dialog
  is answered. In one of the two plays the person approved without their answer. A page
  in another directory, such as a project's `.leaf/`, still asks before each write.
- **Code**: 31 lines of script, 10 of `hooks.json` and 9 of `SKILL.md`.

## Nothing approves a plan but the person

B leaves the approval to Claude Code. A says `allow` only for a choice recorded as the
user's on the question under this exact plan, whose id is new for each request. If
anything fails, it says nothing and the dialog decides. Tried:

- Escape in the terminal, then **Approve the plan** on the page left behind. Claude heard
  of the choice and asked again. It wasn't let out of plan mode.
- **Send it back**, then a new plan. The new plan had a question of its own, unanswered.
- B's hook, given paths to a file in the project, to the project by way of a page's
  directory, and to `/etc`. It allowed none of them.

A has a gap that every decision on a Leaf page shares: a program running as the user
that has the page's key could post the answer. Claude itself is held while the dialog is
up, but a background agent it started isn't. That is another reason to keep the approval
in the terminal.

## The plays

The job was a real one: let `sqlite-utils insert` keep going past rows that won't go in,
with choices that the person wants to make. They go against one recommendation, doubt one
claim ("Show me it happening"), and have it built.

|                                               | Claude Code alone | Leaf today | A            | B           |
| --------------------------------------------- | ----------------- | ---------- | ------------ | ----------- |
| Had to leave plan mode before seeing choices  | 2 of 2            | 2 of 2     | 0 of 2       | 0 of 2      |
| Choices made on                               | an HTML file      | the page   | the terminal | the page    |
| Questions for the person in the terminal      | 0                 | 0          | 7 and 8      | 0           |
| Doubt answered before they approved the build | not asked in time | 0 of 2     | 2 of 2       | 1 of 2      |
| From the request to approving the build       | 5 min             | 6½ min     | 8 min        | 5 and 9 min |
| Project changed before the plan was approved  | the HTML file     | nothing    | nothing      | nothing     |

The times include the pace of whoever played the person, and the machine was busy, so
read them as rough. The doubt wasn't put the same way in each: with today's Leaf the
person commented and chose **Build it** straight after, and Claude Code alone heard of it
only once it had built. So that row says more about A and B than about the other two.

Three fresh Claudes (Opus 5.6) read and looked at all eight plays, with the tools' names
taken out and the order changed for each:

| Judge | Ranking                 | Decided by                                                           |
| ----- | ----------------------- | -------------------------------------------------------------------- |
| 1     | B, A, Leaf today, alone | every choice on a readable page, and one approval that meant "build" |
| 2     | B, A, Leaf today, alone | the same                                                             |
| 3     | A, B, Leaf today, alone | the doubt was answered, with a real run, before the person approved  |

Judges 1 and 2 both asked for the same change to B: A's **Send it back**, so that a
comment reaches Claude while the approval waits. Judge 3 asked for B's page of choices in
A. All three faulted A's button, which then said that Claude would ask before each edit,
since Claude made its edits through shell commands. The button now says that Claude
starts in manual mode.

## What I would build

B first. It is the smaller, it removes the false approval that today's Leaf asks for, and
it leaves approving to Claude Code. Then a hook on `ExitPlanMode` that only ever says
`deny`: **Send it back** on the page Claude already wrote, carrying the comments. That
mends B's one bad moment, and with no `allow` in Leaf, no page can approve a plan.

To try one alone, use the commit before the last for A, and delete the `ExitPlanMode`
entry in `hooks/hooks.json` for B.
