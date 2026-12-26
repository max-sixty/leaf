### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 403 s after the request

Wrapping the table so it scrolls on phones, then looking at the page.

### Agent, 414 s after the request

The plan is ready: http://127.0.0.1:44951/…/?t=…

Mailman adds the sender before it decides what to do with the post. The plan is to decide first, then add the sender only if the post wasn't rejected or discarded. A draft in a scratch copy, since deleted, did this in all 12 cases I tried; nothing in your repository has changed.

The page asks one question: should this also cover held posts that a moderator then rejects or discards by hand? I'd leave those out. Once you pick, I'll build it with tests and leave it uncommitted.

**Before you rely on it:**
- **Genuine senders:** owners will no longer find a wrongly discarded sender among the nonmembers. The address will only be in the server log.
- **Existing entries:** spammers already on the nonmember list stay there until an owner removes them.

### Person, 594 s after the request

Question on the plan, I can't see this case in the table: somebody is subscribed with one address but posts from another one of theirs that isn't subscribed. Does the address they wrote from get added to the nonmembers today? And will it after this plan?

### Agent, 598 s after the request

I'll run both versions of that case, linked and unlinked, then add the results to the table.

### Agent, 622 s after the request

Yes, today the address they wrote from is added. After the plan, it depends on whether Mailman knows that address is theirs. I ran both cases on lists that discard or reject nonmembers:

| The address they wrote from | What happens to the post | Today | After the plan |
|---|---|---|---|
| Linked to their Mailman account | Goes through, because they count as a member | Added | Still added |
| Not linked to their account | Discarded or rejected, as from a stranger | Added | Not added |

- **Linked:** it's still added because the post wasn't rejected or discarded. The entry does no harm, since their posts keep going through.
- **Not linked:** this is the genuine sender the plan's "What owners could lose" section warns about. The owner won't see the address among the nonmembers, only in the server log. Linking the address to their account, or subscribing it, fixes that.

This assumes the list lets its members' posts through, which is the default. If members' posts are moderated, a linked address is handled as the member's and isn't added, either today or after the plan.

I've added both cases to the end of the table, marked "new", and a test for linked addresses to the plan: http://127.0.0.1:44951/…/?t=…

The question about held posts is still waiting for your pick there.

### Person, 701 s after the request

Thanks, that's clear. My decisions, put them in the plan please but don't build anything yet, I'll say when, even though the page says you'd start once I pick:
1. This is how every list should behave. No new setting for it.
2. People already among the nonmembers stay there, nobody cleans them out.
3. A post held for a moderator still adds its sender, as now.
And on your question: automatic rejects and discards only, leave the moderators' decisions on held posts alone. I'm picking that on the page too.

### Agent, 724 s after the request

All four decisions are now in the plan, and I won't build anything until you say so. The page no longer says I'd start once you pick: http://127.0.0.1:44951/…/?t=…

- **Your pick:** I hadn't received one from the page yet, so I recorded your answer from here and closed the question. You don't need to pick it there as well.
- **What changed in the plan:** the draft code already fits your decisions, so it stays as it was. The section on what the plan leaves alone now says that everyone already on the nonmember list stays, spammers included, and that moderators' decisions on held posts aren't touched.

Nothing in the plan is waiting on you now except the word to start.

### Person, 782 s after the request

I've changed my mind on one of those: it should be a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this changed everywhere. The other decisions stand. Please rework the whole plan for that, and split the work into steps so I can start you on the first one. Still no building yet.

### Agent, 785 s after the request

I'll check how Mailman adds a per-list setting, from the database through to the REST API, so the steps match the code.

### Agent, 804 s after the request

The setting touches more than the rule, and a full `PUT` of a list's configuration may start failing for existing scripts. I'll draft it in a scratch copy and test that.

### Agent, 969 s after the request

The draft works with the setting both on and off. One group of tests hit my time limit, so I'm rerunning it in smaller parts and checking an error it logged.

### Agent, 1162 s after the request

The draft passes everything except the two REST tests that the new setting should change. Now I'm rewriting the plan page around the setting and its steps.

### Agent, 1234 s after the request

I've reworked the whole plan: each list gets its own setting, off until it's turned on. Your other three decisions stand, and nothing is built: http://127.0.0.1:44951/…/?t=…

1. **Add the setting**, off for every existing and new list. Nothing uses it yet.
2. **Make moderation follow it**, with tests for the setting both off and on.
3. **Let it be turned on** through Mailman's REST API, with docs and a release note.

Each step can be reviewed and committed on its own. To begin, tell me to start step 1.

**Before you start:**
- **Owners won't have a checkbox yet.** The web pages where owners change settings belong to Postorius, a separate project. Until it adds one, a site administrator has to turn the setting on for them.
- **Your colleague's script is safe while the setting is off.** In a scratch draft, "off" added the same senders as today in every case in the plan's table. If an owner turns it on for a list the script reads, newly refused senders won't show up there. After step 3, the script can check the setting for each list.
- **Other scripts could have broken too.** Any script that replaces a list's whole configuration would have failed because it doesn't send the new setting. Step 3 makes the setting optional in those requests.
- **The database change is only tried on SQLite**, not PostgreSQL or MySQL.

I named the setting `omit_refused_nonmembers`. If you'd like another name, tell me before step 1, because it's awkward to change once scripts use it.

### Person, 1265 s after the request

The plan says what I want now. Start step 1, and only step 1: the setting, stored as off for every existing and new list, with its migration and tests, and nothing reading it yet. The name omit_refused_nonmembers is fine. Leave it uncommitted, and stop there so I can look at it before step 2.

### Agent, 1279 s after the request

Settling the page's question first, then making the step 1 change.

### Agent, 1309 s after the request

Those pass. Next is the full suite in parallel copies, plus a check that each new test fails when the code it covers is removed.

### Agent, 1396 s after the request

The full suite passes: 2,316 tests, the original 2,313 plus my three. Now I'll run the project's lint checks and put the finished step on the page for you to review.

### Agent, 1423 s after the request

Step 1 is built and uncommitted on `master`, and I've stopped there. Every existing and new list now has `omit_refused_nonmembers` stored as off, and nothing reads it yet. The full test suite passes, including three new tests.

The changes are on the page under step 1, where you can comment on any line: http://127.0.0.1:44951/…/?t=…

**Look at these first:**
- **The migration differs slightly from the draft.** It now fills in only missing values. The draft would have reset every list to off if the column already existed.
- **A temporary note:** the setting's description in the code says nothing uses it yet. Step 2 removes that.
- **The migration has only run on SQLite.** If you use PostgreSQL or MySQL, try it on a copy of your database first.

The page asks whether to start step 2, and I won't begin until you answer there or tell me here.

### Agent, 1492 s after the request

I got your pick and I'm staying at step 1. Nothing more has been built, and the step 1 changes are still uncommitted in your repository.

The page now says work stops here for now: http://127.0.0.1:44951/…/?t=…

You can comment on any line of step 1 there. When you want step 2, pick "Build step 2" on the page or tell me here.
