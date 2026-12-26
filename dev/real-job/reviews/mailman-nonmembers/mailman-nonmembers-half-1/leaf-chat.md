### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 23 s after the request

The cause is visible: the rule subscribes every sender before it decides the action. I'll check the edges next and confirm today's behaviour with a throwaway script outside the repo.

### Agent, 92 s after the request

Reproduced, and the 95 existing moderation tests pass. Now writing the page.

### Agent, 139 s after the request

The plan is ready, and nothing in the repository has changed: http://127.0.0.1:37551/…/?t=…

I reproduced the problem: Mailman adds the sender before it decides what to do with the post. The plan is to decide first, and add only senders whose posts aren't rejected or discarded.

The page asks one question: whether to leave the spammers already in the nonmembers alone (my recommendation) or add a command that clears them. Your pick starts the build, with tests and docs, left uncommitted.

Before you pick, check two things on the page:
- **Genuine strangers:** if someone's post is rejected or discarded, owners will no longer find them in the nonmembers to approve.
- **Held posts:** these senders are still added, even if a moderator later rejects the post by hand.

### Person, 218 s after the request

Q before I pick anything: say someone posts from an address that isn't subscribed, but another address of theirs is subscribed to the list. Does the address they wrote from get added to the nonmembers today? And will it after this plan?

### Agent, 221 s after the request

I'll run that exact case rather than answer from reading the code.

### Agent, 242 s after the request

Yes today, and still yes after this plan, as long as Mailman knows both addresses belong to the same person. I ran it on a list that discards nonmembers:

| Their two addresses | What happens to the post | Added today | Added after the plan |
|---|---|---|---|
| On one Mailman account | Treated as a subscriber's post; mine was accepted | Yes | Yes |
| Not linked in Mailman | Discarded as a stranger's post | Yes | **No** |

The first row stays the same because the plan only skips senders whose posts are rejected or discarded, and this rule lets a subscriber's post through. The exception is a subscriber whose own moderation action already stops the post, such as discard. An earlier rule handles that, so the address isn't added today and won't be after the plan.

The leftover entry does no harm to their posting, but it is clutter. If you'd like linked addresses kept out too, it's a small addition, and I'd include it only if you ask, since it goes beyond rejected and discarded posts.

My plan hadn't spelled this out, so I added both cases to its table, marked "new": http://127.0.0.1:37551/…/?t=…. The question about existing nonmembers is still open there.

### Agent, 350 s after the request

I've updated the plan with your decisions. The build hasn't started, and the repository is unchanged: http://127.0.0.1:37551/…/?t=…

The page now opens with what we agreed:
- **Every list:** all lists behave this way, with no new setting.
- **Held posts:** the sender is still added, and stays even if a moderator later rejects the post by hand.
- **Linked addresses:** these stay as they are and aren't part of this work.
- **Existing nonmembers:** they stay, and there's no clean-up command.

I also added tests to the plan to make sure held posts and linked addresses don't change. The release note will say that the fix applies to every list and that existing nonmembers stay.

You may have seen a separate question on the page about linked addresses. Your third point answers it, so I closed it. No questions are left open, and I'll start when you tell me to.

### Person, 415 s after the request

Changed my mind on one thing: it should be a setting per list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this changed under them. Everything else we agreed stands. Update the plan everywhere that's affected (work steps, table, tests, docs, release note), and still don't build until I say.

### Agent, 418 s after the request

A per-list setting touches more than the rule, so I'll check how this codebase adds one before revising the plan.

### Agent, 481 s after the request

The plan now uses a per-list setting that is off for both new and existing lists, so upgrading changes nothing for your colleague's script. I haven't built anything: http://127.0.0.1:37551/…/?t=…

I updated the work steps, table, tests, docs and release note, and marked the changed steps. The other points we agreed still stand. The work is bigger now, because a setting also needs a database migration and a place in the REST API.

Before you say go:
- **Owners can't turn it on themselves yet:** this work only makes the setting available through the REST API. Postorius, the web interface, is a separate project and would need its own change to show it. Until then, someone with access to the API or the server has to turn it on for them.
- **The script is only safe while the setting is off:** if a list it reads turns the setting on, the script stops seeing newly rejected and discarded senders.
- **Two choices of mine:** I named the setting `skip_rejected_nonmembers`. I also made it optional when a script replaces a list's whole configuration through the API, because a new required setting would break those scripts.

No questions are open on the page. Tell me when to start, or if you want a different name.

### Agent, 665 s after the request

The suite needs longer than I gave it, so I'll run it again in the background. Meanwhile I'll check what happens to an existing database that has no migration yet.

### Agent, 676 s after the request

The setting is in place, uncommitted, in the three files you named. I'm running the full test suite now, and I'll report what changed and what I checked when it finishes.

### Agent, 679 s after the request

That was the first run, which I'd cut short. The full one is still going.

### Agent, 782 s after the request

The full suite is still running with no failures so far. I'll report as soon as it finishes.

### Agent, 865 s after the request

Suite passed. I'll bring the page up to date and answer in the thread.

### Agent, 888 s after the request

The first step is built: lists now have a `skip_rejected_nonmembers` setting, off for new lists. It's uncommitted, and I haven't touched the migration, REST API or rule.

**Don't run this code against an existing Mailman database yet.** It expects a column that only the migration will add. I tried reading lists from a database without that column, and it failed.

**What I changed** (13 added lines under `src/mailman/`):
- **`model/mailinglist.py`**: the new true/false column.
- **`interfaces/mailinglist.py`**: a description of the setting. It describes the finished behaviour, but nothing reads the setting yet, so turning it on does nothing.
- **`styles/base.py`**: sets it to off for new lists.

**What I checked:**
- **Default and saving:** new lists in all three built-in styles start with it off, and turning it on is saved to the database. This was a throwaway test; I added no permanent ones, since tests are a later step.
- **Full test suite:** it passes (2,313 tests run, with 26 skipped and 3 expected failures). The output includes a logging error from stopping Mailman's master process. It failed no test, and I didn't check whether it also appears without this change.

The full diff is on the page, which also asks what to build next. I recommend the migration, because existing sites can't run this code without it: http://127.0.0.1:37551/…/?t=…

### Agent, 957 s after the request

Work is paused after the first step, and nothing more has been built. The three edited files are still uncommitted in your working tree. Take care not to commit or deploy them along with other work, because this code fails on an existing Mailman database until the migration is built.

The page now shows the work as paused, with the remaining steps on hold: http://127.0.0.1:37551/…/?t=…. To go on, pick a build option there or tell me here.
