# What Fleet says of a session or page, and what each word rests on

Read at `fff7c3e`. "Harness" is Claude Code's own record of a running process,
`~/.claude/sessions/<pid>.json`. "Listing" is what a page's own server publishes of it
(`server/serving/listing-publisher.ts`), which is all Fleet reads of a page. "Session
list" is `fleet-sessions`, which `scripts/sessions.ts watch` writes each 60 seconds.

## The row

| What it says | Code | Rests on |
| --- | --- | --- |
| A row is there, with its title | `railEntries` | The page's server holds its lock and its listing can be read. The title is the page's `<title>`, or for several pages the harness's name for the session, else its folder |
| Ring turning, "Working" | `sessionWorkStatus` | Harness status `busy`, or an open item on the page's log |
| The agent's line beside the ring | `pageWorkStatus` | The newer of a task's words on the log and the description of the Bash call in the transcript |
| Red mark and `>_`, "Waiting for you in Claude" | `sessionWorkStatus`, `priorityCounters` | Harness status `waiting` |
| Green mark, "Claude awaits" | `sessionWorkStatus` | An open question on any of the session's pages |
| Amber mark, "Stopped" | `pageWorkStatus` | The turn was cut short **and** an update or task on that page was left unanswered |
| Amber mark, "Claude went quiet 20m ago" | `pageWorkStatus` | **A clock**: 15 minutes with no sign of an open turn (`WORKING_GRACE`), used only where the harness gives no status |
| Amber mark, "Won't wake Claude — ask in Claude" | `pageWorkStatus` | Input on the log that no wake took |
| "Not heard from Claude yet" | `pageWorkStatus` | **A clock**: 2 minutes with no receipt (`PICKUP_GRACE`) |
| Grey mark, "Idle" or "Away" | `sessionWorkStatus` | None of the above. The word is only in the row's menu |
| "No agent on the page" | `sessionWorkStatus` | The session's lifecycle record ended, or nobody claims the page |
| "Gone" | `withGone` | The session left the listing while the reader was in the sidebar |
| Number | `priorityCounters` | Open questions on the page's log |
| Blue dot | `unreadIn` | Messages on the log without a `read` event |
| Second line: what waits | `agentReason`, else `waitingTitle` | Fleet's agent's own words, until what waits changes; else the question's title |
| Age | `liveAge` | The `ts` of whichever fact gave the mark |
| Lines added and removed | `changesOf` | `git` in the session's folder, read with the session list |
| "Starting", "Claude Code is starting on this" | `fleetRequests`, `launch.ts` | The press, then a task `launch.ts` writes on the new page |
| "End requested", "Close requested", "Page requested", "Couldn't start" | `fleetRequests` | The press, and the answer on Fleet's log |

## Its place

| What it says | Rests on |
| --- | --- |
| New | The session came from New session and no page of it has been opened |
| Needs attention, Unread, Running, Quiet, Open · no agent | `urgencyRank` and `sessionStep`: the marks above, strongest first |
| Finished | Fleet's agent's word, until the session takes another turn |
| Parked | The user's press, until anything in the row changes |
| Sessions without a page | The session list, less the sessions that hold a listed page. No mark, no status |
| Order within a band | Fleet's agent's rank |
| A goal's heading and its words | Fleet's agent's words, **dated nowhere** |

## Elsewhere

| What it says | Rests on |
| --- | --- |
| Summary's number, and the phone bar's | `sweepStops`: questions on the pages, plus one for each session at a dialog |
| Number beside the sidebar button | How many pages are listed |
| Summary's questions and choices | The listing's `questions` |
| The browser tab's title | The page being read, or "Fleet". It counts nothing |
| The phone's bar | The name of the page being read, and the number above. Nothing says that a session stopped |

## One fact in two places

- **Whether the session is at work, at a dialog or stopped.** The harness record is read by
  each page's server on its own timer and published once for each page, so the listings of
  one session can differ for up to two seconds. `sessionStep` takes one of them.
- **Which sessions run.** The listings say so within a second or so. The session list says so
  each 60 seconds, so for up to a minute a session can be in neither or in the wrong one.
- **The session's name.** Listing (two seconds) and session list (60 seconds).
- **Whether a turn is open.** The harness record, and Leaf's own record written by hooks.
  `claimantTurn` takes the harness's word where it has one.
- **Whether a session from New session is working.** The ring comes from the harness, and the
  words "is starting on this" from a task nobody updates as it goes on.
- **What a turn that failed left.** Leaf's session record knows the turn was cut short. The
  listing carries it only where the page was owed something.
