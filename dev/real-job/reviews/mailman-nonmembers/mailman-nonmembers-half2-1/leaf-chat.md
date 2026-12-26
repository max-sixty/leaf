### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 2 s after the request

I'll load the Leaf skill and look at the moderation code in parallel.

### Agent, 26 s after the request

The cause is in one rule. Before I plan the fix, I'll check who else relies on those nonmember records and reproduce today's behaviour.

### Agent, 54 s after the request

Baseline tests pass. Next I'll reproduce the behaviour with a scratch script outside the repo, and check the manual-moderation path and the ways to clean up existing records.

### Agent, 128 s after the request

The flow rows wrap badly and push the choices below the fold, so I'm tightening them.

### Agent, 144 s after the request

The plan is ready: http://127.0.0.1:40721/…/?t=…

I reproduced the problem: Mailman adds the sender to the nonmembers before it decides what to do with the post. The plan is to decide first. Nothing in the repository has changed.

The page asks whether to also cover posts a moderator rejects or discards by hand; I recommend not. Your pick there starts the work, which I'll leave uncommitted.

Spammers already in the nonmembers will stay, so owners need one last clear-out.

### Person, 190 s after the request

One thing the plan doesn't spell out. Say somebody is subscribed with their work address and posts from their gmail, which isn't subscribed but belongs to the same Mailman user. Does the gmail address get added to nonmembers today? And will it after this plan?

### Agent, 194 s after the request

I'll run that exact case on the current code, since the plan's table should include it.

### Agent, 202 s after the request

My script skipped the per-test setup that creates the domain. Rerunning it with that in place.

### Agent, 221 s after the request

Yes to both: the gmail address is added to nonmembers today, and it still would be after this plan.

- **Today:** I ran this case with the list set to discard, reject and hold. Each time the post was accepted and the gmail address was added to nonmembers. The step that adds senders only asks whether that exact address is subscribed. The check that follows the link to the user's work address comes later, and only decides whether the post gets through.
- **After the plan:** the post is accepted, not rejected or discarded, so the sender is still added. The planned code keeps that on purpose.
- **Exception:** if their own membership is set to discard, the post is thrown away earlier and the gmail address isn't added, today or after.

This is a different problem from the spam one, because these are real subscribers showing up as nonmembers. I could also skip adding any address whose Mailman user is already subscribed, which is a small extra condition in the same rule. The catch is that if they later unsubscribed or unlinked the gmail address, it would count as a new sender on its next post. I've left it out because you didn't ask for it; tell me if you want it in.

I added this case to the plan's table, marked "new": http://127.0.0.1:40721/…/?t=…. The question about posts a moderator rejects or discards by hand is still waiting for your pick there.

### Person, 279 s after the request

Thanks, clear. Leave the linked gmail case as it is, not in this change.
Your question: only posts Mailman rejects or discards itself. Posts a moderator deals with by hand stay as today.
Also, so the plan says it outright:
- this is how every list behaves, no new setting for it
- people already in nonmembers stay there, nobody cleans them out, so drop the 'one last clear-out' bit as something that has to happen
- a post held for a moderator still adds its sender, as now
Put those in the plan, but don't write any code yet even though the page says my pick starts it. I want to read the updated plan first.

### Agent, 303 s after the request

The updated plan is ready to read: http://127.0.0.1:40721/…/?t=…

Your decisions now open the plan under "What we agreed", with your three points stated outright. The clear-out is gone, and both earlier questions are closed.

No code has been written, and the line saying your pick starts the work is gone. The only question left is at the end of the page: whether to build the plan as written. I'll wait for your answer.

### Person, 357 s after the request

Read it, that's what I said, but I've changed my mind on one thing: 'every list, no new setting'. Make it a setting per list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this changed underneath it. So with it off, everything is exactly as today, for existing and new lists. The other answers stand. Please rework the whole plan for that, still no code.

### Agent, 359 s after the request

I need to see how Mailman adds a per-list setting, including the migration, REST and defaults for existing lists, before reworking the plan.

### Agent, 382 s after the request

The closest precedent is `admin_notify_held_with_attachment`. I'll check how it was added, and whether a new setting could break existing REST clients or a rollback.

### Agent, 446 s after the request

The whole plan is reworked around a per-list setting that is off by default for existing and new lists: http://127.0.0.1:40721/…/?t=…. With it off, each list's nonmembers fill up exactly as today, and your other answers stand. Still no code.

Three things to know as you read:

- **Owners can't turn it on themselves yet.** The web pages where they edit their lists (Postorius) are a separate project and need a field for it. Until then, the site administrator has to turn it on for them.
- **Your colleague's script is only affected on lists that turn it on.** Senders rejected while it's on aren't recorded, and turning it off later doesn't bring them back.
- **It now needs a database migration.** Going back to the old version would mean downgrading the database first.

The page still asks whether to build the plan, and I'll wait for your answer. I named the setting `omit_rejected_nonmembers`; if you want another name, say so before I build, because it's hard to change once in use.

### Person, 476 s after the request

Plan now says what I want. The name omit_rejected_nonmembers is fine, and leaving Postorius out is fine. Go ahead, but build only the first step for now, not the whole thing. The page doesn't split it into steps, so I take the first one as the setting itself: column, migration, off for existing and new lists, REST (optional on full replace), with its tests and docs. The moderation rule is step two, don't touch it yet. Leave it uncommitted, and mark on the page what's done and what isn't.

### Agent, 481 s after the request

Go-ahead noted, step one only. I'll put your answers and the split on the page first, then build.

### Agent, 557 s after the request

That notification is for the run I stopped; the full run on the final code is still going. Updating the task line and preparing the page meanwhile.

### Agent, 570 s after the request

A PostgreSQL server is installed here, so I can try the migration on a throwaway database as well.

### Agent, 583 s after the request

Works on PostgreSQL too. While the full suite finishes, I'll rewrite the page around what's done and what's left.

### Agent, 723 s after the request

The tests can be split by package, with a catch-all last part so nothing is missed. I'll stop the serial run and run four parts at once on the final code, one per core.

### Agent, 818 s after the request

Two parts failed. I'll look at why while the other two finish.

### Agent, 823 s after the request

These failures come from my setup, not the code: `ip` isn't installed, so the loopback network never came up in the isolated parts. I'll bring it up another way and rerun all four.

### Agent, 912 s after the request

The whole suite passes on the final code: 2,321 tests. Publishing the page.

### Agent, 924 s after the request

Step one, the setting itself, is built and uncommitted on `master`. The moderation rule is untouched. The page marks step one done and step two not started, and includes the full diff: http://127.0.0.1:40721/…/?t=…

The full test suite passes on SQLite. The migration also passes on PostgreSQL, but I couldn't try MySQL because it isn't installed here.

- **The setting does nothing yet.** An owner's choice is saved, but has no effect until step two. The setting's description and the `NEWS.rst` entry both say so, and step two will remove that wording.
- **Rolling back already takes a database step.** Once this version has started, the old one won't start until the database is downgraded.

The page asks whether to start step two. I won't touch the rule until you answer.

### Agent, 1007 s after the request

I've stopped at step one, and the page now shows step two as on hold: http://127.0.0.1:40721/…/?t=…

The setting is in your working tree, uncommitted, and the moderation rule is unchanged. If you commit or release step one by itself, the setting will be visible over REST but do nothing. The docs say so.

Nothing is waiting on you. When you want step two, pick "Start step two" on the page or tell me here.
