### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 84 s after the request

I'm turning the plan into a Leaf page now. I tried the fix in a throwaway copy, and your repository is untouched. I'm just confirming the full test run before I write that result down.

### Agent, 269 s after the request

The full suite finished and passed, so I'll put that result on the page.

### Agent, 277 s after the request

The plan is ready on a Leaf page: http://127.0.0.1:34995/…/?t=…

Mailman adds the sender to the nonmembers before it decides what to do with the post. The plan is to decide first, then skip adding anyone whose post is rejected or discarded. I tried this in a throwaway copy: rejected and discarded senders stayed off the list, and the existing test suite passed. Nothing in your repository has changed.

The page asks whether to build it. Before you answer, check two limits:
- **Spammers already listed:** they stay there until someone removes them.
- **Held posts:** the sender is still added, even if a moderator later rejects or discards the post. Comment on that point if you want it covered too.

### Person, 292 s after the request

Read the plan, thanks. One thing I can't find in the table: somebody posts from an address that isn't subscribed, but another address of theirs is. Does the address they wrote from get added to the nonmembers today, and will it after this plan?

### Agent, 296 s after the request

I'll run that case on today's code and on the trial version, since the table doesn't cover it.

### Agent, 319 s after the request

Today, yes. After the plan, it depends on whether Mailman knows the two addresses belong to the same person. I ran both cases on a list that discards nonmembers' posts:

| Address they wrote from | Today | After the plan |
|---|---|---|
| **Linked** to the same Mailman user as their subscribed address | Added | **Still added** |
| **Not linked** to it | Added | **Not added** |

- **Linked:** Mailman treats the post as a member's, so it isn't discarded as a nonmember's. The plan only skips senders whose posts are rejected or discarded, so this address is still added. The exception is a member whose own moderation setting discards their posts: nothing is added, today or after.
- **Not linked:** Mailman can't tell it's the same person, so it treats them like any stranger and discards the post. On a list that holds nonmembers' posts instead, the address would still be added.

The table was missing both cases, so I've added them, marked "new", and included them in the planned tests: http://127.0.0.1:34995/…/?t=…

The plan's approach hasn't changed. If you'd rather linked addresses weren't added either, comment on that row and I'll work it into the plan. The page has two questions for you: whether to build it, and whether to cover held posts that a moderator later rejects or discards.

### Agent, 395 s after the request

Held senders stay as they are: if someone was added because their post was held, they remain listed whatever the moderator decides. I've recorded that choice on the page, and the rest of the plan is unchanged.

Two questions are still waiting for you there: http://127.0.0.1:34995/…/?t=…
- **Linked addresses:** should a member's other address, linked to the same Mailman user, still be added when they post from it? The plan currently keeps adding it, as today.
- **Build:** should I go ahead with the plan? Nothing gets built until you say so.

### Person, 410 s after the request

Answers: this is how every list should behave, no new setting for it. People already among the nonmembers stay there, nobody cleans them out. A post held for a moderator still adds its sender, as now, whatever the moderator does later (I picked that on the page too). Linked addresses: leave them as the plan has them. Please put these in the plan. Don't build yet, I'll tell you when.

### Agent, 435 s after the request

All of your answers are now in the plan, in a “What you decided” section near the top: http://127.0.0.1:34995/…/?t=…

- **Every list:** they all behave this way, with no new setting.
- **Existing nonmembers:** they stay, and nobody is cleaned out.
- **Held posts:** the sender is still added, whatever the moderator does later.
- **Linked addresses:** they're still added, as the plan had it.

I took the build question off the page, so nothing there is waiting on you. Nothing in your repository has changed, and I won't start building until you tell me to.

### Person, 502 s after the request

I've changed my mind on one of those: it should be a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break otherwise. The other answers stand. Update the plan please, and still no building until I say.

### Agent, 580 s after the request

The plan now makes this a setting for each list, off by default: http://127.0.0.1:34995/…/?t=…

I tried it in the throwaway copy. With the setting off, every case in the table gave the same nonmembers as today, so your colleague's script would keep finding what it does now. Your other answers stand, and nothing in your repository has changed.

Making it a setting brings some new consequences:
- **Turning it on affects the script:** on that list, the script stops seeing newly rejected or discarded senders. Check with your colleague before turning it on for a list the script reads.
- **No switch in the web interface yet:** Postorius, where owners usually change list settings, is a separate project. Until it adds a field, someone with access to Mailman's REST API has to turn the setting on for the owner.
- **More work than before:** it now needs a database migration and a REST API field. Any client that replaces a list's whole configuration through the API must also start sending the new setting.

I've called the setting `exclude_refused_nonmembers`; tell me if you'd like another name. I won't start building until you say so.

### Person, 771 s after the request

Plan reads right now. The name exclude_refused_nonmembers is fine, keep it. Go ahead and build the first step of the work only: Add the setting (step 1). Stop after that, don't start the migration, REST or the rule. Leave it uncommitted and tell me what you changed and how you checked it's off by default.

### Agent, 982 s after the request

Step 1 is in and the full test suite passes. I'm just recording the result on the plan page.

### Agent, 992 s after the request

Step 1 is built and uncommitted: lists now have an `exclude_refused_nonmembers` setting, and new lists start with it off. It does nothing yet, because the rule doesn't read it until a later step.

**Don't run this checkout against an existing Mailman database until step 2, the migration, is in.** The code now expects a column those databases don't have. When I removed the column in a test, loading a list failed with "no such column". A brand-new database gets the column automatically.

**What changed** (12 added lines in three files under `src/mailman/`)
- `model/mailinglist.py`: the new yes/no column.
- `styles/base.py`: sets it to off for new lists.
- `interfaces/mailinglist.py`: describes what the setting does.

**How I checked it's off by default**
- In a throwaway copy, I created a list with each of the three built-in styles, saved it and read it back from the database. The setting was off every time.
- Turning it on for one list was saved, and the other two stayed off.
- This covers new lists only. Setting existing lists to off is the migration's job.

The full existing test suite passes, as do the style checks on the three files. I haven't added permanent tests for the default, since tests are a later step in the plan.

The plan page now shows step 1 as done, with its diff, and records the name as settled: http://127.0.0.1:34995/…/?t=…

I've stopped there. The migration is next, when you say so.
