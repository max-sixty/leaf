### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 23 s after the request

The rule adds every sender before it has decided anything. I'll check what else depends on that record, then reproduce the behaviour.

### Agent, 43 s after the request

Tests run here, so I can measure today's behaviour in a throwaway copy and leave the repo untouched.

### Agent, 142 s after the request

I've finished the plan and put it on a Leaf page: http://127.0.0.1:42457/…/?t=…

I reproduced the problem in a scratch copy: Mailman adds the sender to the nonmembers before it decides what to do with the post. The plan is to decide first, and add nobody if the post is rejected or discarded. Nothing in your repository has changed.

**Your decision:** the page asks whether this should also cover held posts that a moderator rejects or discards by hand. I recommend covering automatic refusals only. Once you pick, I'll build it with tests and leave it uncommitted.

**Before you rely on it:**
- Real people whose posts are refused will no longer appear in the nonmembers either, so an owner who wants to let one in must add the address by hand.
- Entries already on the list stay, so owners still need to clear the current backlog once.

### Person, 217 s after the request

Read the plan, thanks. One thing I can't find in it: someone is subscribed with one address but posts from another of their addresses, one that isn't subscribed itself. Does that address they wrote from get added to the nonmembers today? And will it after this plan?

### Agent, 221 s after the request

I'll run that exact case rather than answer from reading the code.

### Agent, 238 s after the request

Yes, it gets added today. After this plan, it depends on whether Mailman knows the address is theirs. I ran both cases on a list that discards nonmember posts:

| Address they wrote from | What happens to the post | Added today | Added after the plan |
|---|---|---|---|
| Linked to their Mailman account | Accepted, because they count as a subscriber | Yes | **Yes, still** |
| Not linked to their account | Discarded, like a stranger's post | Yes | **No** |

The linked address is still added because the plan only skips senders whose posts are refused, and this post is accepted. If the subscriber's own moderation action is reject, discard, hold or accept, an earlier rule handles the post and the linked address isn't added. I confirmed that for discard; the others follow the same path in the code.

The plan did miss this, so I've added both cases to the [table on the page](http://127.0.0.1:42457/…/?t=…#case-table) and a test for the linked address.

You could argue that a subscriber's linked address shouldn't be listed as a nonmember at all. That would be a small addition to the same rule, but it goes beyond what you asked for, so I've left it out. If you want it, tell me and I'll add it to the plan. The question about moderators' refusals is still open on the page.

### Person, 339 s after the request

I picked 'automatic refusals only' on the page. Don't start building yet, just put my answers in the plan:
- this is how every list should behave, no new setting for it
- people already among the nonmembers stay there, nobody cleans them out
- a post held for a moderator still adds its sender, as now
- your linked-address question: leave that as it is today, not part of this

### Agent, 317 s after the request

You picked automatic refusals only, so I'm building that now. The linked-address question stays open and doesn't block it.

### Agent, 347 s after the request

Stopping the build. I had already edited files, so I'll save that diff outside the repository, restore your tree, then update the plan.

### Agent, 374 s after the request

All your answers are now in the plan, near the top under "What you decided": http://127.0.0.1:42457/…/?t=…#agreed. Both earlier questions are closed, and the linked-address one is recorded as staying as it is today.

**I had already started building when your message arrived.** The page had said your pick would start the work, so I had edited four files: the rule, its tests and two docs. I've restored all four, and your repository is unchanged. I hadn't run any of that code. The diff is saved at `/tmp/tmp.ssghxS4uEi/started-build.patch`, a temporary folder, in case it's useful later.

I won't touch the repository until you say so. When you're ready, choose "Start building" at the bottom of the page or tell me here.

### Person, 415 s after the request

Changed my mind on one thing: make this a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if every list changed. The rest of my answers stand. Update the plan, still no building.

### Agent, 422 s after the request

Your other answers stand. First I'll check what a new per-list setting involves in this codebase.

### Agent, 478 s after the request

The plan now makes this a setting for each list, off unless its owner turns it on: http://127.0.0.1:42457/…/?t=…. Your other answers are unchanged, nothing has been built, and the repository is untouched.

I've called the setting `skip_refused_nonmembers`; tell me if you'd like another name. It makes the work bigger than the original one-rule change, because it also needs a database migration, which sets it to off for every existing list.

**What the setting means in practice:**
- **Your colleague's script:** it's unaffected on lists that leave the setting off. If an owner turns it on for a list the script reads, newly refused senders stop appearing there.
- **Where owners can change it:** at first, only through the REST API or the Mailman shell. The Postorius web pages are a separate project, so the setting has to be added there too before owners see it.
- **Scripts that replace a list's whole configuration through REST:** they'll get an error until they include the new setting. Mailman already does this for existing settings, so I kept to it. Changing one setting at a time still works.

When you're ready, choose "Start building" on the page or tell me here.

### Person, 578 s after the request

Plan says what I want now, and the name skip_refused_nonmembers is fine. Build only the first step: the failing tests in rules/tests/test_moderation.py. Not the setting or the rule change yet. Stop after that and tell me what you wrote, which tests fail and why.

### Agent, 586 s after the request

Only step 1, then: the tests, with nothing touched outside that file.

### Agent, 615 s after the request

The tests fail where I expected. Before reporting, I'll check in the scratch copy that the planned rule change would make them pass.

### Agent, 641 s after the request

Step 1 is done, and I've stopped there. I added 14 tests to `src/mailman/rules/tests/test_moderation.py`, uncommitted. Six fail, as they should, and the other 8 pass, as do the file's 22 existing tests.

**These six fail,** all for the same reason: with the setting on, the refused sender must not be in the nonmembers, but it is. The rule still adds every sender before deciding about the post, and nothing reads `skip_refused_nonmembers` yet.

| Failing test (each starts `test_refused_`) | The refused post |
|---|---|
| `by_list_default` | The list rejects or discards nonmembers |
| `by_these_nonmembers` | The sender matches a reject or discard pattern on a list that holds |
| `by_action_of_another_sender` | A second sender is a nonmember whose own action is reject or discard |
| `with_several_senders` | It has two unknown senders, and neither should be added |
| `unlinked_address_of_member` | A subscriber writes from an address Mailman doesn't know is theirs |
| `through_incoming_runner` | It goes through the real incoming queue and is discarded |

The first five each try both reject and discard, so the test run reports 11 failures rather than 6.

**The eight that pass** protect what must not change:
- Refused senders are still added when the setting is off, and on a new list by default.
- Existing nonmembers stay.
- Senders are still added when their post is held, accepted or deferred, matches an accept pattern, or comes through Usenet.
- A subscriber's linked address, or an unknown `Reply-To` on their post, is still added.

**What to know before the next step:**
- **The setting doesn't exist yet.** The tests just set `skip_refused_nonmembers` on the list object, so they don't check that it is saved or available through REST. Those tests come with step 2.
- **The tests can pass.** In a scratch copy with a draft of the rule change, all 36 tests in the file passed.
- **Style checks haven't been run**, because `flake8` and `isort` aren't installed here.

The [plan page](http://127.0.0.1:42457/…/?t=…#continue-q) is up to date and asks whether to carry on with steps 2 to 6. I won't change anything more until you say so.

### Agent, 769 s after the request

Work stops at the tests, as you picked. The only change in the repository is `src/mailman/rules/tests/test_moderation.py`, uncommitted. The setting and the rule change haven't been started.

Until they're built, six of the new tests will keep failing, so committing this file on its own would make the test suite fail.

The [plan](http://127.0.0.1:42457/…/?t=…) now shows the work as paused, and nothing on it is waiting on you. To pick it up again, choose "Build steps 2 to 6" there or tell me here.
