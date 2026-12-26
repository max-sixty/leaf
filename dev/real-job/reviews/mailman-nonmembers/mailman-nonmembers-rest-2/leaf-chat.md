### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 82 s after the request

I've traced the cause and confirmed it by running test posts through today's code. Now I'm writing the plan up as the Leaf page.

### Agent, 134 s after the request

The plan is ready: http://127.0.0.1:43833/…/?t=…

Mailman adds the sender to the nonmembers before it decides what to do with the post. The plan is to decide first, then skip adding anyone if the post is rejected or discarded. I confirmed today's behaviour by running test posts through it. Nothing in the repository has changed, and the fix itself is untested.

**Your decision:** the page asks whether this should also cover held posts that a moderator later rejects or discards. I recommend covering only automatic rejects and discards, which is the case you described. Once you pick, I'll build it with tests and leave it uncommitted.

**Before you rely on it:**
- Owners will no longer see a real person whose post was discarded by mistake in the nonmembers, only in Mailman's log.
- Spammers already in the nonmembers will still need one last manual cleanup.

### Person, 303 s after the request

Question on the plan before I answer it. Say someone is subscribed with one address but posts from another address of theirs that isn't subscribed. Does the address they posted from get added to the nonmembers today, and will it after this plan? The table only covers a member with an unknown second address, I can't tell if that's the same thing.

### Agent, 307 s after the request

I'll run both versions of that case through today's code, since what matters is whether Mailman knows the two addresses belong to the same person.

### Agent, 331 s after the request

It's not the same thing. That row meant a post sent from the subscribed address, with an unknown address in `Reply-To` or `Sender`. For your case, it depends on whether the other address is linked to the person's Mailman account. I ran both versions through today's code:

| Address they posted from | Today | After the plan |
|---|---|---|
| **Linked to their account** | Added to the nonmembers, and the post goes through | The same |
| **Not linked**, on a list that rejects or discards | Added, and the post is rejected or discarded | Not added; the post is still rejected or discarded |

If the address isn't linked, Mailman can't tell it belongs to a subscriber, so it treats the post like any stranger's. On a list that holds nonmember posts, an unlinked address is still added, as it is today.

The linked row assumes the usual member setting, which passes members' posts on to the later checks. If the list or that subscriber has a specific action set, such as accept or hold, that applies first and the address isn't added, today or after.

I've split that row on the [plan page](http://127.0.0.1:43833/…/?t=…) to show these cases separately, and added a test for both to the plan. The plan's approach hasn't changed. The page still asks which rejects and discards to cover, and whether there's an issue number to cite in the release note.

### Person, 461 s after the request

Picked 'only automatic rejects and discards' on the page. A post held for a moderator still adds its sender, as now. Other things to put in the plan: this is how every list should behave, no new setting for it. People already in the nonmembers stay there, nobody cleans them out. Don't build yet, I want to read the updated plan first.

### Agent, 438 s after the request

You picked automatic rejects and discards only. I'll record that on the page, then build it.

### Agent, 486 s after the request

You asked me not to build yet, but I'd already started when your pick came in. I'm stopping now: I'll save the work as a patch outside the repository and put the code back as it was.

### Agent, 526 s after the request

The updated plan is ready to read: http://127.0.0.1:43833/…/?t=…

**Now in the plan:** your three decisions are listed near the top:
- Only automatic rejects and discards count, so a held post still adds its sender.
- Every list behaves this way, with no new setting.
- Nobody already in the nonmembers is removed.

The release note won't cite an issue number, as you picked on the page.

**I had already started building:** your pick on the page reached me before your message asking me to wait. I've taken that work out, and the repository is back to how it was. I saved it as a patch in the page's folder, `files/early-build.patch`. Its nine new tests and the 95 existing moderation tests passed, but I stopped the full test suite before it finished.

I won't build anything until you say so. When you've read the plan, choose "Build it, uncommitted" on the page, or comment on anything you want changed.

### Person, 613 s after the request

Read it, answers are all in. But I'm changing my mind on one: it should be a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this applied everywhere. The other decisions stand. Update the plan for that, with the steps in the order you'd build them, and don't build yet.

### Agent, 616 s after the request

Understood: a per-list setting, off by default, and still no building. First I'll check what adding a list setting involves here, so the steps come from the code.

### Agent, 652 s after the request

I've got what I need. Rewriting the plan around the setting:

### Agent, 694 s after the request

The plan now makes this a setting for each list, off by default, with six steps in the order I'd build them: http://127.0.0.1:43833/…/?t=…

Your other decisions stand, and nothing in the repository has changed.

**Before you approve it:**
- **Owners can't switch it on themselves yet.** I can add the setting to Mailman's REST API here, but the web interface, Postorius, is a separate project and needs its own change. Until then, a site administrator has to turn it on for them.
- **Your colleague's script is unaffected while the setting is off.** If one of their lists turns it on, newly rejected senders will be missing from what the script reads, so they should know before that happens.
- **The setting's name will be hard to change after release.** I'd call it `skip_rejected_nonmembers`, and it covers discards too. Tell me if you'd like another name.

I won't build until you choose "Build it, uncommitted" on the page or tell me here.

### Person, 794 s after the request

Plan says what I want now, and the name skip_rejected_nonmembers is fine. Build step 1 only (the reorder in the rule, no change in behaviour, nothing for the setting yet), leave it uncommitted, then stop and show me what changed in the diff and the test results. Not steps 2 to 6. I'm not using the Build button because it covers all six.

### Agent, 805 s after the request

I'll build step 1 only, starting from the rule code in the saved patch, with every sender still added as today. I'll settle the name on the page first.

### Agent, 861 s after the request

Step 1 is built and behaves the same as the old rule. I'll put the diff and results on the page and move the plan on to match.

### Agent, 888 s after the request

The page is live but the diff's data didn't load, because the page wasn't yet using it. It is now, so I'll load it again and look at the result.

### Agent, 909 s after the request

Step 1 is built and uncommitted, and I've stopped there. The full diff and test results are on the page: http://127.0.0.1:43833/…/?t=…#step1

**What changed:** only `src/mailman/rules/moderation.py`. The rule now chooses what to do with a post before it adds the senders, and it still adds them for every post. The choosing and adding code moved into two helpers. No tests were edited, and the setting isn't in the code yet.

**Test results:**
- **Moderation tests:** all 95 existing ones pass.
- **Incoming mail, chains and REST membership tests:** 123 ran with no failures. One was skipped and one is marked in the code as an expected failure.
- **Old rule against new:** I ran both on 1,050 combinations of senders and list settings. The outcome, the recorded reason and the nonmembers matched every time.

I didn't run the full test suite, since that's step 6. The style checker, `flake8`, isn't installed here, so that check hasn't been run either.

The page now has `skip_rejected_nonmembers` as the agreed name. I replaced the old Build button with a question about whether to go on to steps 2 to 6, and I won't start them until you say so.

### Agent, 975 s after the request

I've stopped at step 1, as you picked. The change to `src/mailman/rules/moderation.py` is still uncommitted in your working tree. No list behaves differently yet, so spammers' addresses will keep being added until the remaining steps are built and a list turns the setting on.

The page now shows steps 2 to 6 on hold: http://127.0.0.1:43833/…/?t=…#next-q

To carry on, pick the other option there or tell me here which step to build.
