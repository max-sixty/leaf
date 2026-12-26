11:07:47 CHECK fork (103497, 267, 430) 0.0471 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Also cover held posts a moderator rejects?", "text": "Question: when a post is held and a moderator later rejects or discards it, should the sender also be taken off the list's nonmembers?\n\nAnswers:\n- Leave held senders as they are: the plan stays as written, covering only posts Mailman rejects or discards automatically. The sender is added when the post is held and stays listed whatever the moderator decides.\n- Cover held posts too: I add this to the plan, so a sender added because their post was held doesn't stay listed once a moderator rejects or discards it.\n\nAdvice: none given beyond how I read the request: \"I read your request as being about lists that turn posts away automatically\".\n\nAlso relevant: holding is the default action for nonmembers' posts. The answer settles the plan's scope and doesn't start the build, which the page asks about separately.", "passage": "Remove a held sender when a moderator later rejects or discards the post.", "again": "", "quote": "Held posts: the sender is still added, even if a moderator later rejects or discards the post. Comment on that point if you want it covered too."}], "findings": []}
11:07:50 WRITER complete (0, 0, 353) 0.0173 === 1: Also cover held posts a moderator rejects?
When a post is held and a moderator later rejects or discards it, should the sender also be taken off the list's nonmembers?

I read your request as being about lists that turn posts away automatically. Holding is the default action for nonmembers' posts, though, and the sender is added when the post is held.

Your answer settles the plan's scope and doesn't start the build, which the page asks about separately.

<lf-options id="held-sender-scope">
<lf-option id="held-sender-scope-leave" label="Leave held senders as they are"><strong>Leave held senders as they are</strong> The plan stays as written, covering only posts Mailman rejects or discards automatically. A held sender stays listed whatever the moderator decides.</lf-option>
<lf-option id="held-sender-scope-cover" label="Cover held posts too"><strong>Cover held posts too</strong> I add this to the plan, so a sender added because their post was held doesn't stay listed once a moderator rejects or discards it.</lf-option>
</lf-options>
11:08:28 CHECK fork (109675, 0, 418) 0.0476 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Keep adding members' linked addresses?", "text": "Question: when a member posts from another address linked to the same Mailman user, should that address still be added to the list's nonmembers?\n\nAnswers:\n- Keep adding linked addresses: the plan stays as written, and the address is added as it is today.\n- Stop adding linked addresses: I work this into the plan, so a member's linked address is no longer added when they post from it.\n\nAdvice: none given.\n\nWhat else it rests on: Mailman treats the post as a member's, so it isn't discarded as a nonmember's. The plan only skips senders whose posts are rejected or discarded, which is why this address is still added. The exception is a member whose own moderation setting discards their posts: nothing is added, today or after. The answer settles the plan's scope and doesn't start the build, which the page asks about separately.", "passage": "a member posts from their other address, which is linked to the same Mailman user", "again": "", "quote": "If you'd rather linked addresses weren't added either, comment on that row and I'll work it into the plan."}], "findings": []}
11:08:31 WRITER complete (0, 0, 365) 0.0175 === 1: Keep adding members' linked addresses?
When a member posts from another address linked to the same Mailman user, should that address still be added to the list's nonmembers?

Mailman treats the post as a member's, so it isn't discarded as a nonmember's. The plan only skips senders whose posts are rejected or discarded, which is why this address is still added. The exception is a member whose own moderation setting discards their posts: nothing is added, today or after.

Your answer settles the plan's scope and doesn't start the build, which the page asks about separately.

<lf-options id="linked-address-nonmembers">
<lf-option id="linked-address-nonmembers-keep" label="Keep adding linked addresses"><strong>Keep adding linked addresses</strong> The plan stays as written, and the address is added as it is today.</lf-option>
<lf-option id="linked-address-nonmembers-stop" label="Stop adding linked addresses"><strong>Stop adding linked addresses</strong> I work this into the plan, so a member's linked address is no longer added when they post from it.</lf-option>
</lf-options>
11:09:41 CHECK fork (114360, 0, 15) 0.0411 {"asks": [], "findings": []}
11:10:21 CHECK fork (119333, 224, 15) 0.0427 {"asks": [], "findings": []}
11:12:49 CHECK fork (141273, 383, 404) 0.0584 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Keep the name exclude_refused_nonmembers?", "text": "Question: is `exclude_refused_nonmembers` the right name for the new per-list setting, or would you like another?\n\nAnswers:\n- Keep `exclude_refused_nonmembers`: the plan stays as written.\n- Another name: you tell me the name in your own words and I put it in the plan.\n\nAdvice: none given; I only said \"I've called the setting `exclude_refused_nonmembers`; tell me if you'd like another name.\"\n\nWhat else it rests on: \"refused\" is meant to cover both rejected and discarded posts. The name becomes the database column and the REST API field, so it is easiest to change before the build. Answering settles the name only and doesn't start the build, which waits until you say so.", "passage": "a yes/no list attribute I’ve called exclude_refused_nonmembers", "again": "", "quote": "I've called the setting `exclude_refused_nonmembers`; tell me if you'd like another name."}], "findings": []}
11:12:52 WRITER complete (0, 0, 302) 0.0162 === 1: Keep the name exclude_refused_nonmembers?
Is `exclude_refused_nonmembers` the right name for the new per-list setting, or would you like another?

"Refused" is meant to cover both rejected and discarded posts. The name becomes the database column and the REST API field, so it is easiest to change before the build.

Answering settles the name only. The build still waits until you say so.

<lf-options id="nonmember-setting-name">
<lf-option id="nonmember-setting-name-keep" label="Keep exclude_refused_nonmembers"><strong>Keep <code>exclude_refused_nonmembers</code></strong> The plan stays as written.</lf-option>
<lf-option id="nonmember-setting-name-other" label="Use another name"><strong>Use another name</strong> Tell me the name in a reply and I'll put it in the plan.</lf-option>
</lf-options>
11:19:41 CHECK fork (151813, 0, 247) 0.0563 {"asks": [], "findings": []}
