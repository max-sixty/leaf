### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 4 s after the request

I'll read the code paths around this rule and Leaf's authoring references.

### Agent, 36 s after the request

The rule itself is clear now. Next I'll reproduce today's behaviour from outside the repo and check what else depends on these entries.

### Agent, 127 s after the request

The page reads well, but the decision sits below the first screen, so I'll tighten the top before serving it.

### Agent, 146 s after the request

The plan is ready: http://127.0.0.1:40715/…/?t=…

The nonmember rule adds every sender before it decides what to do with the post. The plan is to decide first and skip the add when the post is rejected or discarded. I confirmed today's behaviour by running it on a copy; the fix itself isn't built or tested, and nothing in your repository has changed.

- **Your decision:** the page asks whether to stop new entries only, which I recommend, or also add a command that clears the spammers already listed. Once you pick, I'll build it with tests and leave it uncommitted.
- **The downside:** if a real person's post is discarded, owners will no longer find them in the nonmembers to approve. They would have to add the address themselves.

### Person, 194 s after the request

Question before I decide: if somebody posts from an address that isn't subscribed, but another address of theirs is subscribed to the list, does the address they wrote from get added to the nonmembers today? And will it after this plan? I couldn't see that case in your table.

### Agent, 198 s after the request

I can see the answer in the code, but I'll run it before you rely on it, then add the case to the table.

### Agent, 218 s after the request

Yes, it gets added today, and yes, it still would after this plan. That's if both addresses belong to the same Mailman user and the list uses the default member settings. The post is accepted as a member's post, so the sender wasn't rejected or discarded and the plan leaves that case alone.

I ran today's behaviour to check. The "after" answers follow from the plan, which isn't built yet. Two things change the answer:

- **The addresses aren't linked in Mailman:** it can't tell they're the same person, so it treats them as a stranger. On a list that rejects or discards nonmembers, their post is refused and the address is added today, but wouldn't be after the plan.
- **The subscribed address has its own accept, hold, reject or discard action** (or the list sets one for all members): that action is applied first, and the address they wrote from is never added, today or after.

I could also stop adding linked addresses of subscribers. It would be a small extra change, but it goes beyond rejected and discarded posts, so I've left it out. If you want it, say so here or under "Something else…" on the page.

The case is now in the table, marked "new", with the two exceptions below it: http://127.0.0.1:40715/…/?t=…

Your decision about the spammers already listed is still open there.

### Agent, 282 s after the request

You picked "Stop new entries only", so I'm starting the build. First I'll record that on the page.

### Person, 304 s after the request

I picked 'stop new entries only' on the page. So people already in the nonmembers stay there, nobody cleans them out. Also: this is how every list should behave, no new setting for it. And a held post still adds its sender, same as now. Leave linked addresses of subscribers as they are, no extra change there. Please put those in the plan, and don't build anything yet, I'll say when.

### Agent, 304 s after the request

The new tests fail for the right reason. Now I'll change the rule and update the docs, including a full-chain example that runs as a test.

### Agent, 331 s after the request

You said not to build yet, but I had already started after your pick. I'm stopping now, beginning with the test run, and checking exactly what I changed.

### Agent, 338 s after the request

All of the diff is mine, and the tree was clean before I started. I'll save it as a patch outside the repo, put the repo back, and bring the plan up to date.

### Agent, 368 s after the request

All four decisions are now in the plan, and nothing is being built: http://127.0.0.1:40715/…/?t=…

**I had already started building when your message arrived**, because the page said your pick would start the work. I stopped and took all my edits back out, so your repository is clean again. I saved them as a patch, `~/.local/state/leaf/pages/nonmember-roster-plan/files/early-draft.patch`, to start from when you say go.

With those edits in place, the 105 moderation-related tests passed. I stopped the full test suite before it finished, and the style checks haven't been run.

I read "a held post still adds its sender" to include posts a moderator later rejects or discards: that sender stays in the nonmembers, as now. The plan says so; tell me if you meant something else.

No questions are open. Tell me when to build.

### Person, 410 s after the request

All four are in, and your reading of held posts is right. But I've changed my mind on one: it should be a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this changed for everyone. The other three decisions stand. Please rework the plan for that, the steps too, and still don't build anything until I say.

### Agent, 413 s after the request

The closest precedent is the recent per-list flag `admin_notify_held_with_attachment`, so I'll trace everything it touched.

### Agent, 481 s after the request

I've reworked the plan around a per-list setting that's off by default, including the steps: http://127.0.0.1:40715/…/?t=…

Your other three decisions stand. Nothing has been built, and the repository is still clean.

The rule change stays small, but the setting adds a database migration and a REST API option, each with its own tests. Before you say go, you should know:

- **Owners can't turn it on themselves at first.** This repository is only Mailman's core. The web interface, Postorius, is a separate project and would need its own field for the setting. Until then, a site admin has to switch it on for them.
- **Your colleague's script is safe while the setting is off.** If a list it reads turns the setting on, the script stops seeing new rejected senders there, so agree on those lists first.
- **Other scripts are protected too.** The REST API refuses a full configuration update that leaves out any setting. I plan to make this one optional there, so existing scripts keep working.
- **The name will be hard to change later.** I've called it `omit_rejected_nonmembers`, and it covers discarded posts too. Tell me if you'd prefer something else.

I'll start when you say go.

### Person, 562 s after the request

The plan now says what I want, and the name omit_rejected_nonmembers is fine. Go ahead, but build only the first step on the list, 'Add the setting to the list'. Leave the migration, REST, rule change, docs and the rest for later, and stop after step 1 so I can look. Leave it uncommitted, and tell me which files you changed and what you ran to check it. That answers both questions on the page.

### Agent, 565 s after the request

Building step 1 only. First I'll record your two answers on the page, then look at the three places I'll edit.

### Agent, 587 s after the request

That error is the useful part: step 1 alone can't open a database created before the change. Dropping the column also broke my other check, so I'll rerun that one on its own.

### Agent, 593 s after the request

The setting itself works. I'm waiting for the full test suite before I report back.

### Agent, 799 s after the request

Step 1 is built and uncommitted, and I've stopped there. Lists now have `omit_rejected_nonmembers`, off by default, but nothing reads it yet, so posts are treated exactly as before.

**Don't run this code against an existing Mailman database yet.** I tested that case, and Mailman fails with "no such column" as soon as it loads a list. Step 2, the migration, fixes that. New databases are fine.

**Files changed**, all under `src/mailman/`:
- `interfaces/mailinglist.py`: declares and describes the setting. The description already says what the setting will do once the rule changes in a later step.
- `model/mailinglist.py`: adds the database column.
- `styles/base.py`: sets it to off for new lists.

**What I ran:**
- **Full test suite:** it passes, with 2,313 tests run, 26 skipped and 3 expected failures.
- **A throwaway check on a copy of the code:** new lists in all three built-in styles start with the setting off, and turning it on for one list is saved without affecting the others.
- **Not run:** the project's style checks, because `flake8` and `isort` aren't installed here. I only checked that no added line is too long.

I added no permanent tests, since those are a later step in the plan. The plan page is up to date: http://127.0.0.1:40715/…/?t=…

When you've had a look, tell me whether to go on to step 2.

### Person, 883 s after the request

Before I sign off step 1: paste me the full git diff and git status here, please, so I can see the actual lines. Don't start step 2 yet.

### Agent, 893 s after the request

`git status`:

```
On branch master
Changes not staged for commit:
  (use "git add <file>..." to update what will be committed)
  (use "git restore <file>..." to discard changes in working directory)
	modified:   src/mailman/interfaces/mailinglist.py
	modified:   src/mailman/model/mailinglist.py
	modified:   src/mailman/styles/base.py

no changes added to commit (use "git add" and/or "git commit -a")
```

`git diff`, in full:

```diff
diff --git a/src/mailman/interfaces/mailinglist.py b/src/mailman/interfaces/mailinglist.py
index 96b2e8249..353d1465e 100644
--- a/src/mailman/interfaces/mailinglist.py
+++ b/src/mailman/interfaces/mailinglist.py
@@ -666,6 +666,15 @@ class IMailingList(Interface):
         without any other checks.
         """)
 
+    omit_rejected_nonmembers = Attribute(
+        """Flag controlling whether rejected senders are kept off nonmembers.
+
+        Normally, any unknown sender who posts to the mailing list is added to
+        its nonmembers.  When this flag is True, senders whose posts are
+        rejected or discarded by nonmember moderation are not added.  Existing
+        nonmembers are not affected.  The default is False.
+        """)
+
     # Bounces.
     bounce_info_stale_after = Attribute(
         """Number of days after which bounce info is considered stale.
diff --git a/src/mailman/model/mailinglist.py b/src/mailman/model/mailinglist.py
index 294361224..7735e31fc 100644
--- a/src/mailman/model/mailinglist.py
+++ b/src/mailman/model/mailinglist.py
@@ -197,6 +197,7 @@ class MailingList(Model):
     nntp_prefix_subject_too = Column(Boolean)
     nonmember_rejection_notice = Column(SAUnicode4Byte)
     obscure_addresses = Column(Boolean)
+    omit_rejected_nonmembers = Column(Boolean)
     owner_chain = Column(SAUnicode)
     owner_pipeline = Column(SAUnicode)
     personalize = Column(Enum(Personalization))
diff --git a/src/mailman/styles/base.py b/src/mailman/styles/base.py
index dc2b06cf2..4677370d5 100644
--- a/src/mailman/styles/base.py
+++ b/src/mailman/styles/base.py
@@ -73,6 +73,7 @@ class BasicOperation:
         mlist.personalize = Personalization.none
         mlist.default_member_action = Action.defer
         mlist.default_nonmember_action = Action.hold
+        mlist.omit_rejected_nonmembers = False
         mlist.subscription_policy = SubscriptionPolicy.confirm
         mlist.unsubscription_policy = SubscriptionPolicy.confirm
         mlist.member_roster_visibility = RosterVisibility.moderators
```

That's 11 added lines and none removed. Nothing is staged, and there are no untracked files.

I haven't started step 2. Its question is still open on the page, so you can answer there or here once you've signed off step 1.

### Person, 970 s after the request

Step 1 is what I wanted, signed off. Not going on to step 2 now: leave the migration and everything after it until I come back and tell you. Keep step 1 uncommitted.

### Agent, 982 s after the request

Step 1 is signed off and stays uncommitted in your working tree. I won't start the migration or anything after it until you tell me to.

Until the migration is in, don't run this working tree against an existing Mailman database, because it fails as soon as it loads a list.

The plan page now shows the work as paused after step 1, with no open questions. Its link stops working when this session ends. When you're ready, ask me to pick up the nonmember plan and I'll reopen the page and continue from step 2.
