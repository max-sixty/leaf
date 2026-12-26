### Person, 0 s after the request

Plan how to do this before any code is written: on a list that rejects or discards posts from people who aren't subscribed, Mailman still adds every one of those senders to the list's nonmembers, so the owners keep clearing out spammers by hand. A sender whose post is rejected or discarded shouldn't end up there. Make it a Leaf page.

### Agent, 71 s after the request

I've traced the cause and reproduced it in a throwaway copy, and your repo is untouched. Now I'm writing the plan page.

### Agent, 130 s after the request

The plan is ready: http://127.0.0.1:36065/…/?t=…

Mailman adds the sender before deciding what to do with the post, so the plan is to decide first and skip adding anyone whose post is rejected or discarded. I reproduced the problem in a throwaway copy. The code on the page is an untested sketch, and nothing in your repository has changed.

- **Your decision:** the page asks whether senders should also be removed when an owner turns down a held post by hand. I recommend leaving that alone. Once you pick, I'll build it with tests and leave it uncommitted.
- **Finding rejected senders:** owners will no longer find a wrongly rejected person in nonmembers to approve them, so they'd have to add that person themselves.
- **Existing entries:** addresses already in nonmembers stay, so owners have that backlog to clear one last time.

### Person, 293 s after the request

Question on the plan before I answer yours. Say someone is subscribed with their work address and posts from their gmail, which isn't subscribed but is linked to the same person in Mailman. Does the gmail address get added to nonmembers today? And will it after this plan? I couldn't find that case in the table.

### Agent, 300 s after the request

I'll run that exact case instead of answering from reading the code.

### Agent, 310 s after the request

Confirmed. I'll add the case to the table.

### Agent, 322 s after the request

Yes to both: the gmail address gets added to nonmembers today, and it still will after this plan.

Mailman first sees that the gmail address itself isn't subscribed, so it adds it. Only then does it notice that the address belongs to a subscriber, and it lets the post through as a member's. The plan only skips adding senders whose post is rejected or discarded, so this case doesn't change. I ran it against both today's code and the sketched change, on lists that hold, reject or discard nonmembers, and got the same result each time.

That is with the default member setting, "defer". If the person's own posts are set to accept, hold, reject or discard, an earlier rule handles the post and the gmail address is never added.

The extra entry doesn't affect their posts while they stay subscribed, but it is clutter. I left it out because you asked about rejected and discarded posts. Skipping linked addresses too would be a small addition to the same rule, so tell me if you want it in the plan.

You were right that the table missed this. I've added it as a row, along with a test for it in the steps: http://127.0.0.1:36065/…/?t=…

The question about held posts is still open there.

### Person, 377 s after the request

Thanks, clear. Leave the linked-address case as it is, not in this change. Answer to your held posts question: automatic rejects and discards only, as you recommend. A post held for a moderator still adds its sender, as now, and the sender stays if the owner then turns it down. Also: this is how every list should behave, no new setting for it. And people already among the nonmembers stay there, nobody cleans them out. Put all that in the plan, but don't start building yet, I'll tell you when.

### Agent, 413 s after the request

The plan now opens with everything you decided, and nothing on it is waiting for an answer: http://127.0.0.1:36065/…/?t=…

I also added two checks to the test step: a held post's sender stays after an owner turns the post down, and people already in nonmembers stay when a new post of theirs is rejected or discarded.

I haven't started building, and your repository is unchanged. When you tell me to go, I'll build it with its tests and leave it uncommitted for you to review.

### Person, 502 s after the request

Sorry, I've changed my mind on one thing: it should be a setting for each list after all, off unless the list's owner turns it on. A colleague has a script that reads the nonmembers of the lists that reject, and it would break if this changed under them. So with it off, a list does exactly what it does today. Everything else I told you stands. Please rework the plan for that, and still don't build yet.

### Agent, 504 s after the request

A per-list setting touches more of Mailman, so I'll check how existing ones are wired before I rework the plan.

### Agent, 601 s after the request

I've reworked the plan around a setting for each list, off by default: http://127.0.0.1:36065/…/?t=…

With it off, a list adds the same senders and handles posts the same way as today. That covers every existing list after the upgrade, and every new one. Your other decisions stand whether the setting is on or off. I'd call it `skip_refused_nonmembers`, which is easy to change before building.

Three things to know before you give the go-ahead:

- **Owners can't switch it on themselves yet.** This repository only offers the setting through Mailman's REST API, which uses one site-wide login. Until Postorius, the separate web interface, gets a matching switch, a site administrator has to turn it on for them. The plan doesn't cover Postorius.
- **Your colleague's script is only safe on lists that leave it off.** If an owner turns it on for a list the script reads, newly rejected senders stop appearing there, so your colleague should know about it.
- **One kind of script is affected even with it off.** Any script that replaces a list's whole configuration in one request will have to include the new setting, or Mailman will refuse the request. Scripts that only read nonmembers aren't affected.

The new version of the code sketch hasn't been run. Nothing is built, your repository is unchanged, and I'll start when you tell me to.

### Person, 698 s after the request

Plan says what I want now, and the name skip_refused_nonmembers is fine. Go ahead and build step 1 only: add the setting (model, interface, migration, off for new lists, REST). Don't touch the moderation rule or the later steps yet. Leave it uncommitted, and tell me what you changed and what you checked.

### Agent, 728 s after the request

The setting is in and a new list serves it over REST. Next I'm testing the upgrade on a real database made by the old code, then running the full suite.

### Agent, 744 s after the request

No Postfix here, so I'll use Mailman's null mail server setting for this throwaway site.

### Agent, 815 s after the request

Those two failures are just my own kills. Each run can have a private network, so I'll split the suite into four groups that together cover every test, and run them for the old and new code at once.

### Agent, 910 s after the request

Only the runners group is still going, so I'll look at the REST failures while it finishes.

### Agent, 946 s after the request

Both failures are the ones the plan predicted: a test and a doc page that list every setting. To confirm that's the only cause, I'll add the entry to both in the throwaway copy and rerun them.

### Agent, 957 s after the request

The only cause is the missing entry: with it added, all 40 tests in that group pass. I'll put step 1's result on the page while the runners group finishes.

### Agent, 988 s after the request

Step 1 is built and uncommitted: every list now has `skip_refused_nonmembers`, and it's off. Turning it on does nothing yet, because the moderation rule doesn't read it until step 3. The full change is on the page: http://127.0.0.1:36065/…/?t=…

**What I changed** (under `src/mailman`)
- **Model and interface:** I added the setting and a description of what it does, in the two `mailinglist.py` files.
- **Migration:** a new one, `c5e2a7d1f043`, adds the column and sets it to off for existing lists.
- **New lists:** they start with it off (`styles/base.py`).
- **REST:** the setting can be read and changed through the API (`rest/listconf.py`).

**What I checked**
- **Upgrade:** I created a SQLite site with two lists on the old code, then opened it with the new code. Both lists had the setting off, and so did a new one. I didn't try PostgreSQL or MySQL.
- **REST:** the setting turns on and off, rejects invalid values, and changing it on one list didn't affect another.
- **Full test suite:** all 2,313 tests ran on both the old and new code. The old code has no failures, and the new code has two:
  - `test_put_configuration` in `rest/tests/test_listconf.py`
  - the examples in `rest/docs/listconf.rst`
- **`flake8`:** not run, because it isn't installed here.

**The two failures will stay until steps 2 and 4.** Both files list every setting and don't include this one yet. I left them alone because you asked for step 1 only. With the setting added to them in a throwaway copy, both passed. If you want to commit step 1 on its own, those two updates should go in with it.
