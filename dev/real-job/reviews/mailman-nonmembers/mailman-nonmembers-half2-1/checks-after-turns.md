10:43:40 CHECK fork (116347, 201, 15) 0.0411 {"asks": [], "findings": []}
10:44:59 CHECK fork (123360, 0, 465) 0.0508 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Skip linked addresses of subscribers too?", "text": "Question: when a subscriber posts from another address linked to the same Mailman user, such as a gmail address beside their subscribed work address, should the plan also stop that address being added to nonmembers?\n\nAnswers:\n- Leave it as it is: the post is accepted and the linked address is still added to nonmembers, as today.\n- Skip linked addresses: any address whose Mailman user is already subscribed is no longer added. It is a small extra condition in the same rule. The catch is that if they later unsubscribed or unlinked the gmail address, it would count as a new sender on its next post.\n\nAdvice given: none either way. I said \"I've left it out because you didn't ask for it; tell me if you want it in.\"\n\nAlso relevant: this is a different problem from the spam one, \"because these are real subscribers showing up as nonmembers\".", "passage": "A subscriber posts from another address linked to their Mailman user", "again": "", "quote": "I could also skip adding any address whose Mailman user is already subscribed, which is a small extra condition in the same rule. [...] I've left it out because you didn't ask for it; tell me if you want it in."}], "findings": []}
10:45:02 WRITER complete (0, 0, 351) 0.0173 === 1: Skip linked addresses of subscribers too?
Should the plan also stop a linked address being added to nonmembers when its Mailman user is already subscribed, such as a gmail address beside a subscribed work address?

This is a different problem from the spam one, because these are real subscribers showing up as nonmembers. I've left it out because you didn't ask for it; tell me if you want it in.

<lf-options id="linked-address-nonmembers">
<lf-option id="linked-address-nonmembers-keep" label="Keep adding linked addresses"><strong>Keep adding linked addresses</strong> The post is accepted and the address is still added to nonmembers, as today.</lf-option>
<lf-option id="linked-address-nonmembers-skip" label="Skip linked addresses"><strong>Skip linked addresses</strong> <span class="lf-tag">small extra condition in the same rule</span> If the subscriber later unsubscribed or unlinked the gmail address, it would count as a new sender on its next post.</lf-option>
</lf-options>
10:46:18 CHECK fork (134016, 0, 15) 0.0446 {"asks": [], "findings": []}
10:48:44 CHECK fork (175842, 348, 370) 0.0639 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Keep the name omit_rejected_nonmembers?", "text": "Question: should the new per-list setting be called `omit_rejected_nonmembers`, or do you want another name?\n\nAnswers:\n- Keep `omit_rejected_nonmembers`: I use that name when I build the plan.\n- Use another name: tell me which, and I put it in the plan before any code is written.\n\nAdvice: none given beyond the name being my choice.\n\nAnything else it rests on: \"if you want another name, say so before I build, because it's hard to change once in use.\" The setting is true or false; true keeps senders of posts Mailman rejects or discards itself out of that list's nonmembers.", "passage": "The name is my choice, so comment here if you want another", "again": "", "quote": "I named the setting `omit_rejected_nonmembers`; if you want another name, say so before I build, because it's hard to change once in use."}], "findings": []}
10:48:47 WRITER complete (0, 0, 298) 0.0159 === 1: Keep the name omit_rejected_nonmembers?
Should the new per-list setting be called `omit_rejected_nonmembers`, or do you want another name? It is true or false; true keeps senders of posts Mailman rejects or discards itself out of that list's nonmembers.

If you want another name, say so before I build, because it's hard to change once in use.

<lf-options id="nonmember-setting-name">
<lf-option id="nonmember-setting-name-keep" label="Keep omit_rejected_nonmembers"><strong>Keep <code>omit_rejected_nonmembers</code></strong> I use that name when I build the plan.</lf-option>
<lf-option id="nonmember-setting-name-other" label="Use another name"><strong>Use another name</strong> Reply with the name you want, and I put it in the plan before any code is written.</lf-option>
</lf-options>
10:56:39 CHECK fork (219215, 285, 15) 0.0661 {"asks": [], "findings": []}
10:58:02 CHECK fork (222162, 174, 15) 0.0663 {"asks": [], "findings": []}
