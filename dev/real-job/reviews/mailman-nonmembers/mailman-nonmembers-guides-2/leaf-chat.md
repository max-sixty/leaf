### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 75 s after the request

I've confirmed the behaviour by running posts through today's code, and nothing in the repo has changed. Now I'm writing the plan page.

### Agent, 138 s after the request

The plan is ready: http://127.0.0.1:35813/…/?t=…

Mailman adds the sender before it decides what to do with the post. The plan is to decide first, and add the sender only if the post isn't rejected or discarded. I confirmed today's behaviour by running test posts, but the fix is only a sketch so far and nothing in the repo has changed.

**Your decision:** the page asks whether this should also cover held posts that a moderator later rejects or discards by hand. I'd leave those out. Once you pick, I'll build it with tests and leave it uncommitted.

**Before you rely on it:** spammers already on the nonmember list will stay there until an owner removes them. Owners also won't see a real person there if that person's post was rejected, though the rejection is still logged.

### Person, 298 s after the request

Read the plan. One thing it doesn't say: when someone posts from an address that isn't subscribed, but another address of theirs is subscribed, does the address they wrote from get added to the nonmembers today? And will it after this plan?

### Agent, 302 s after the request

I'll run that case through today's code, then add it to the page.

### Agent, 322 s after the request

Yes to both: that address is added today, and it still will be after this plan, as long as Mailman knows the two addresses belong to the same person.

I ran these cases through today's code on a list that discards nonmember posts; the "after" column is what the plan intends:

| The address they wrote from | Their post | Added today | Added after |
|---|---|---|---|
| Linked to the same Mailman account as the subscribed one | Accepted | Yes | Yes |
| Linked, but that subscriber's own posts are set to discard | Discarded | No | No |
| Not linked, so Mailman sees a stranger | Discarded | Yes | **No** |

The first row stays as it is because the post is accepted, and the plan only skips senders whose posts are rejected or discarded.

The last row is the one to watch. A real subscriber writing from an unlinked address will no longer show up in the nonmembers, so an owner would only find them in the log.

I've added all three cases to the table on the page: http://127.0.0.1:35813/…/?t=…. The question there about posts a moderator discards by hand is still open, and I'll start building once you pick.

### Person, 418 s after the request

I picked 'only automatic rejections and discards' on the page. Please don't write any code yet, I'll tell you when. Just put these in the plan first: 1) this is how every list behaves, no new setting for it. 2) people already in the nonmembers stay there, nobody cleans them out. 3) a post held for a moderator still adds its sender, same as now, whatever the moderator does with it later. Anything else small, you choose.

### Agent, 396 s after the request

You picked automatic rejections and discards only, so I'm building that now. First I'll record the decision on the page.

### Agent, 433 s after the request

Stopping here. I'd already started on the code when your message arrived, so I'm taking those edits out first, then updating the plan.

### Agent, 448 s after the request

The plan now has all three of your points, in a "What we agreed" section near the top: http://127.0.0.1:35813/…/?t=…

- **Every list:** they all behave this way, with no new setting.
- **Existing nonmembers:** they stay, and nothing cleans them out.
- **Held posts:** the sender is still added, whatever the moderator does later. I also added a test for this to the plan.

**I had started on the code:** the page said I'd build once you picked, so I had already edited the moderation rule and its test file when your message came in. I've undone both edits, and the repo is clean again. I hadn't run any of that code, so the sketch in the plan is still untested.

The one smaller choice I made is also on the page: discarded senders' addresses will still be recorded in Mailman's site-wide address table, just not in the list's nonmembers.

Nothing on the page is waiting on you. I won't write any code until you tell me to start.

### Person, 505 s after the request

The plan reads right, but I've changed my mind on one thing: the no-new-setting answer. Make it a setting on each list after all, off by default, so a list behaves exactly as today unless its owner turns it on. Reason: a colleague has a script that reads the nonmembers of the lists that reject, and it would break if they stopped being added. Existing nonmembers staying and held posts still adding the sender don't change. Update the whole plan for this, including whatever the setting needs (database migration, REST, docs, tests), and split it into steps so I can have you build them one at a time. Still no code until I say.

### Agent, 508 s after the request

I'll trace how the most recent per-list settings were added, so the steps cover everything this one needs. I'm only reading, not editing the repo.

### Agent, 615 s after the request

The plan now has a setting on each list, off by default, and no code has been written: http://127.0.0.1:35813/…/?t=…

It's split into five steps, and Mailman keeps working after each one:

1. **Rule:** rearrange it to decide first and then add the sender, with no change in behaviour.
2. **Storage:** add the setting to every list, turned off, with the database migration.
3. **Behaviour:** make the rule obey the setting.
4. **REST:** let the setting be read and changed for each list.
5. **Finish:** write the release note and run the full checks.

Tests and docs are part of the step they belong to.

**Before you rely on it:**
- **Owners can't turn it on from the web interface yet.** Postorius is a separate project and needs its own change. Until then, someone with REST or Mailman shell access has to do it for them.
- **Your colleague's script is safe only where the setting is off.** Check with them before turning it on for a list the script reads.

**Two small choices I made:**
- **Name:** I called the setting `omit_refused_nonmembers`, where "refused" means rejected or discarded.
- **Full configuration updates:** the setting is optional when a script replaces a list's whole configuration over REST. Otherwise, scripts that don't know about it would start failing.

When you're ready, tell me to build step 1. I'll stop after it and leave the work uncommitted.

### Person, 704 s after the request

Plan says what I want, the name omit_refused_nonmembers and the optional PUT are fine. Go ahead and build step 1 only, then stop. When done, show me the diff and the test results: I want to see that no list behaves differently and that nothing of the setting is in there yet.

### Agent, 712 s after the request

I'll write the tests first and run them against today's code, then rearrange the rule and run them again.

### Agent, 734 s after the request

All nine new tests pass on today's code. Now the rearrangement itself, plus a side-by-side comparison of the old and new rule over many combinations.

### Agent, 923 s after the request

3,500 comparisons, and the old and new rule never differ. While the full suite finishes, I'll check that this comparison would actually catch a difference, and prepare the page.

### Agent, 1024 s after the request

The full suite passes. Next I'll publish the results and the diff on the page.

### Agent, 1041 s after the request

Step 1 is built and uncommitted, and I've stopped there. The full diff and test results are at the top of the page: http://127.0.0.1:35813/…/?t=…

- **No list behaves differently.** I ran the committed rule and the new one on the same 3,500 combinations of list settings and senders. The decisions, recorded reasons and resulting nonmembers never differed. Nine new tests of today's behaviour also pass on the code before and after the change.
- **Nothing of the setting is in yet.** `omit_refused_nonmembers` appears nowhere in `src`. Only `rules/moderation.py` and its test file changed.
- **Nothing else broke.** The full suite ran 2,322 tests with no failures; 26 were skipped and 3 are marked as expected to fail. This was on SQLite only, not PostgreSQL or MySQL.

The rule's diff looks bigger than the change is, because most of it is existing code moved into two helper functions. No existing test was edited.

Step 2, storing the setting with its database migration, is next when you tell me to start it.
