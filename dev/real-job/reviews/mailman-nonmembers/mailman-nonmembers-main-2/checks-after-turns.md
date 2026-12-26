08:27:07 CHECK fork (120039, 268, 15) 0.0428 {"asks": [], "findings": []}
08:28:22 CHECK fork (127233, 0, 484) 0.0529 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Also stop adding subscribers’ linked addresses?", "text": "Question: when a subscriber posts from another address that belongs to the same Mailman user, should the plan also stop adding that address to the list's nonmembers?\n\nAnswers:\n- Keep adding them: the plan stays as it is. The post is accepted as a member's post and the address they wrote from is still added to nonmembers, as today.\n- Stop adding them too: a small extra change to the same rule, so a subscriber's linked address no longer appears in nonmembers. Their post is still accepted.\n\nAdvice: none given as a recommendation. What I said: \"It would be a small extra change, but it goes beyond rejected and discarded posts, so I've left it out.\"\n\nAlso relevant: this only concerns addresses linked to one Mailman user. Unlinked addresses are treated as strangers and follow the rest of the plan.", "passage": "Discarding list, sender’s other address is subscribed and both belong to the same Mailman user", "again": "", "quote": "I could also stop adding linked addresses of subscribers. It would be a small extra change, but it goes beyond rejected and discarded posts, so I've left it out. If you want it, say so here or under \"Something else…\" on the page."}], "findings": []}
08:28:25 WRITER complete (0, 0, 378) 0.0185 === 1: Also stop adding subscribers’ linked addresses?
When a subscriber posts from another address that belongs to the same Mailman user, should the plan also stop adding that address to the list's nonmembers?

Their post is accepted either way. Stopping this would be a small extra change to the same rule, but it goes beyond rejected and discarded posts, so I've left it out.

This only concerns addresses linked to one Mailman user. Unlinked addresses are treated as strangers and follow the rest of the plan.

<lf-options id="linked-address-nonmembers">
<lf-option id="linked-address-nonmembers-keep" label="Keep adding linked addresses"><strong>Keep adding linked addresses</strong> <span class="lf-tag">As today</span> The plan stays as it is.</lf-option>
<lf-option id="linked-address-nonmembers-stop" label="Stop adding linked addresses too"><strong>Stop adding linked addresses too</strong> <span class="lf-tag">Small extra change</span> A subscriber's linked address no longer appears in nonmembers.</lf-option>
</lf-options>
08:30:48 CHECK fork (150507, 0, 15) 0.0492 {"asks": [], "findings": []}
08:32:46 CHECK fork (181690, 0, 685) 0.0709 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Name the setting omit_rejected_nonmembers?", "text": "Question: should the new per-list setting be called `omit_rejected_nonmembers`, or would you prefer another name?\n\nAnswers:\n- Use `omit_rejected_nonmembers`: I build the setting under that name.\n- Another name: tell me the name in your own words and I use it throughout the plan and the build.\n\nMy advice: \"I've called it `omit_rejected_nonmembers`, and it covers discarded posts too.\"\n\nWhat else it rests on: the name is hard to change once scripts use it. Nothing is built yet, so changing it now costs nothing. Answering this does not start the build; I still wait for your go-ahead.", "passage": "I’d call it omit_rejected_nonmembers; it covers discarded posts too.", "again": "", "quote": "The name will be hard to change later. I've called it `omit_rejected_nonmembers`, and it covers discarded posts too. Tell me if you'd prefer something else."}, {"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Start building the per-list setting?", "text": "Question: shall I start building the reworked plan, a per-list setting, off by default, that keeps rejected and discarded senders out of a list's nonmembers?\n\nAnswers:\n- Start building: I make the change with its database migration, REST API option, tests and docs, and leave it uncommitted.\n- Hold off: nothing in the repository changes, and the plan stays open for your edits.\n\nMy advice: none given.\n\nWhat else it rests on: you asked me not to build anything until you say so, and the repository is clean.", "passage": "I’ll build it when you say so.", "again": "", "quote": "I'll start when you say go."}], "findings": []}
08:32:51 WRITER complete (0, 0, 661) 0.0248 === 1: Name the setting omit_rejected_nonmembers?
Should the new per-list setting be called `omit_rejected_nonmembers`, or would you prefer another name?

Nothing is built yet, so changing it now costs nothing, but it will be hard to change once scripts use it. Answering this does not start the build; I still wait for your go-ahead.

<lf-options id="setting-name">
<lf-option id="setting-name-omit" label="Use omit_rejected_nonmembers" recommended><strong>Use <code>omit_rejected_nonmembers</code></strong> I build the setting under that name.</lf-option>
<lf-option id="setting-name-other" label="Use another name"><strong>Use another name</strong> Tell me the name in a reply, and I use it throughout the plan and the build.</lf-option>
</lf-options>

=== 2: Start building the per-list setting?
Shall I start building the reworked plan: a per-list setting, off by default, that keeps rejected and discarded senders out of a list's nonmembers?

You asked me not to build anything until you say so, and the repository is clean.

<lf-options id="start-build">
<lf-option id="start-build-go" label="Start building"><strong>Start building</strong> I make the change with its database migration, REST API option, tests and docs, and leave it uncommitted.</lf-option>
<lf-option id="start-build-hold" label="Hold off"><strong>Hold off</strong> Nothing in the repository changes, and the plan stays open for your edits.</lf-option>
</lf-options>
08:34:33 CHECK fork (192933, 0, 15) 0.0605 {"asks": [], "findings": []}
08:38:02 CHECK fork (195402, 0, 385) 0.0691 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Go on to step 2, the migration?", "text": "Question: after looking at step 1 (the new per-list setting omit_rejected_nonmembers, declared, stored and off for new lists, uncommitted), should I go on to step 2, the database migration that adds the setting's column to existing databases and sets it off for every existing list?\n\nAnswers:\n- Build step 2: I add the migration and leave it uncommitted.\n- Hold off: nothing more changes in the repository; step 1 stays uncommitted for you to look at or ask for changes.\n\nAdvice: none given on whether to proceed.\n\nWhat it rests on: until step 2 is in, this code can't be used with an existing Mailman database. I tested that, and Mailman fails with \"no such column\" as soon as it loads a list. New databases are fine.", "passage": "The other steps wait for your word.", "again": "", "quote": "When you've had a look, tell me whether to go on to step 2."}], "findings": []}
08:38:05 WRITER complete (0, 0, 353) 0.0179 === 1: Go on to step 2, the migration?
Step 1 is ready for you to look at, uncommitted: the new per-list setting `omit_rejected_nonmembers` is declared, stored and off for new lists.

Step 2 is the database migration. It adds the setting's column to existing databases and sets it off for every existing list. Until it is in, this code can't be used with an existing Mailman database: I tested that, and Mailman fails with "no such column" as soon as it loads a list. New databases are fine.

After looking at step 1, should I go on to step 2?

<lf-options id="step-2-migration">
<lf-option id="step-2-migration-hold" label="Hold off on step 2"><strong>Hold off on step 2</strong> Nothing more changes in the repository. Step 1 stays uncommitted for you to look at or ask for changes.</lf-option>
<lf-option id="step-2-migration-build" label="Build step 2"><strong>Build step 2</strong> I add the migration and leave it uncommitted.</lf-option>
</lf-options>
08:39:33 CHECK fork (197196, 1130, 15) 0.0682 {"asks": [], "findings": []}
08:41:02 CHECK fork (199632, 0, 15) 0.063 {"asks": [], "findings": []}
