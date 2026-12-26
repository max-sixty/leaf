### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 9 s after the request

The working directory moved; rereading from the repo.

### Agent, 81 s after the request

The probe reproduced the bug and turned up the edge cases, and the repo is still clean. Writing the page now.

### Agent, 152 s after the request

The plan is ready to review: http://127.0.0.1:39111/…/?t=…

Mailman adds the senders to the nonmembers before it decides what to do with a post. The plan is to decide first, then add them only if the post wasn't rejected or discarded. I confirmed today's behaviour by running test posts, but the fix itself is only a sketch, and nothing in the repository has changed.

**Your decision:** the page asks whether this should also cover held posts that a moderator rejects or discards by hand. I'd leave those alone. Once you pick, I'll build it with tests and leave it uncommitted.

**Before you rely on it:**
- **Wrongly discarded people:** owners will no longer see them in the nonmembers, only in Mailman's log.
- **Existing entries:** spammers already in the nonmembers stay there, so owners would need to clear those out once.

### Person, 200 s after the request

One thing I can't find on the page: say someone is subscribed with one address but posts from another address of theirs that isn't subscribed. Does the address they wrote from get added to the nonmembers today, and will it be after this plan?

### Agent, 204 s after the request

It isn't on the page. I'll run that case on the current code, then add it.

### Agent, 222 s after the request

Today, yes: the address they wrote from is always added. After the plan, it depends on whether Mailman knows that address is theirs. On a list that rejects or discards nonsubscribers:

| The address they posted from | What happens to the post | Added today | Added after |
|---|---|---|---|
| **Linked to their Mailman account** | Goes through, because Mailman recognises them as a subscriber | Yes | Yes |
| **Not linked** | Rejected or discarded, like a stranger's | Yes | No |

I ran both cases on the current code to confirm today's behaviour. The "after" column is what the plan intends, since nothing is built yet.

The linked address is still added because the plan only skips senders whose post was turned down. This assumes the subscriber isn't moderated: if their own posts are set to be held, rejected or discarded, that's decided earlier, and the address isn't added either today or after.

In the unlinked case, the owner would no longer see that address in the nonmembers, only in Mailman's log. Linking the address to the subscriber's account fixes it for future posts.

Both cases are now in the page's table, marked "new", and the planned tests will cover them: http://127.0.0.1:39111/…/?t=…

The question about posts a moderator turns down by hand is still waiting for your pick there.

### Person, 318 s after the request

I picked 'only posts Mailman turns down itself' on the page. So a post held for a moderator still adds its sender, as now. Two more things to put in the plan: this is how every list should behave, no new setting for it. And people already among the nonmembers stay there, nobody cleans them out, no cleanup script or anything. Don't build yet, just update the plan.

### Agent, 296 s after the request

You picked the narrower scope, so I'm building it now. First I'll have the page show what was agreed.

### Agent, 342 s after the request

You said not to build yet, but I'd already started when that arrived. I'm taking my edits back out of the repository, keeping them as a patch outside it, and updating the plan.

### Agent, 363 s after the request

The plan now has all three of your decisions near the top: http://127.0.0.1:39111/…/?t=…

- **Held posts:** a post held for a moderator still adds its sender, even if the moderator then turns it down.
- **Every list:** they all behave this way, with no new setting.
- **Existing nonmembers:** they stay, with no cleanup script, command or migration.

**I had already started building when your message arrived.** The page had said I'd build once you picked. I've taken those edits out, and the repository is back to how it was. The draft is saved outside it, at `~/.local/state/mailman-nonmember-draft.patch`. With the draft in place, the 80 existing moderation tests and 10 new ones passed, but I hadn't run the full suite or the style checks, or updated the docs.

I won't build anything until you say so. The page now asks whether to go ahead, so you can answer there when you're ready.

### Person, 417 s after the request

Changed my mind on one answer: make it a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it'd break otherwise. The other two answers stand. Rework the plan for that, all of it, steps included, and don't build yet.

### Agent, 421 s after the request

Before reworking it, I'm checking what a per-list setting involves in this codebase.

### Agent, 459 s after the request

The setting touches the database, the REST API and new-list defaults as well as the rule. I'm rewriting the whole page around it.

### Agent, 511 s after the request

I've reworked the whole plan, steps included, around a setting for each list that starts off: http://127.0.0.1:39111/…/?t=…

With the setting off, a list behaves exactly as it does today, so your colleague's script keeps working. Your other two answers stand. Nothing is built, and the repository is unchanged.

The setting has some consequences to know about:

- **Owners can't turn it on themselves yet.** With this change alone, a site administrator has to do it, through the REST API or on the server. Owners who use the Postorius web interface would need a field added there, which is a separate project and not in this plan.
- **Upgrading doesn't fix anything by itself.** Spammers keep piling up on each list until someone turns the setting on for it.
- **The script still misses senders on lists that turn it on.** It would no longer see newly rejected or discarded senders there, so leave the setting off for any list it reads.
- **Another kind of script could break.** Any script that replaces a list's whole configuration through the REST API will get an error until it includes the new setting. Check whether your colleague has one of those too.

The work is now bigger: it adds a database migration, a REST field and tests for both settings. I've called the setting `omit_rejected_nonmembers`. It's easiest to rename before it's built, so tell me if you'd like something else.

The page still asks whether to build it, and I won't start until you say so.

### Person, 614 s after the request

Plan's right now, and omit_rejected_nonmembers is fine as the name. Build just the first step, 'Add the setting to the list': the column, its description and off for new lists. Not the migration or anything after it. Leave it uncommitted. When you're done show me the diff and what you ran to check it.

### Agent, 644 s after the request

The default and persistence checks pass. The existing-database check only failed because it needs a flag to run as root in this scratch directory, so I'm rerunning it.

### Agent, 654 s after the request

Step 1 is written and its own checks pass, but the full test suite is still running. I'll send the diff and all the results when it finishes.

### Agent, 840 s after the request

The full suite passes. I'm putting the diff and checks on the page.

### Agent, 860 s after the request

Step 1 is built and uncommitted: each list now has `omit_rejected_nonmembers`, and it's off for new lists. It has no effect yet, because the rule that reads it is step 5.

**Don't run this code against an existing Mailman database yet.** The column is missing there until step 2, the migration, adds it. I tried it on a scratch database made by the old code, and `mailman lists` failed with `no such column: mailinglist.omit_rejected_nonmembers`. New databases get the column.

```diff
--- a/src/mailman/interfaces/mailinglist.py
+++ b/src/mailman/interfaces/mailinglist.py
@@ -666,6 +666,19 @@ class IMailingList(Interface):
         without any other checks.
         """)
 
+    omit_rejected_nonmembers = Attribute(
+        """Flag controlling whether the senders of rejected and discarded
+        postings are kept out of the list's nonmembers.
+
+        When this is False (the default), every sender of a posting who is
+        neither a member nor a nonmember of the mailing list is added to its
+        nonmembers, whatever happens to the posting.  When this is True, the
+        senders are not added if nonmember moderation rejects or discards the
+        posting.  Senders of postings which are held for a moderator are
+        always added, even if the moderator later rejects or discards the
+        posting.  Existing nonmembers are never removed.
+        """)
+
     # Bounces.
--- a/src/mailman/model/mailinglist.py
+++ b/src/mailman/model/mailinglist.py
@@ -197,6 +197,7 @@ class MailingList(Model):
     obscure_addresses = Column(Boolean)
+    omit_rejected_nonmembers = Column(Boolean)
     owner_chain = Column(SAUnicode)
--- a/src/mailman/styles/base.py
+++ b/src/mailman/styles/base.py
@@ -73,6 +73,7 @@ class BasicOperation:
         mlist.default_nonmember_action = Action.hold
+        mlist.omit_rejected_nonmembers = False
         mlist.subscription_policy = SubscriptionPolicy.confirm
```

**What I ran**
- **Full test suite** (`.venv/bin/nose2`): 2,313 tests ran and none failed; 26 were skipped and 3 are expected failures.
- **Temporary test, kept outside the repository:** lists made with each of the three built-in styles start with the setting off. Turning it on for one list is saved and leaves another list off.
- **Style:** `git diff --check` is clean. I didn't run `flake8`, because it isn't installed here.

I added no permanent tests, since those are step 6. The page has the full diff and these results, and steps 2 to 8 wait until you ask: http://127.0.0.1:39111/…/?t=…
