07:46:05 CHECK fork (109299, 284, 15) 0.0412 {"asks": [], "findings": []}
07:50:15 CHECK fork (116722, 359, 390) 0.0515 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster", "title": "Also stop listing members' linked addresses?", "text": "Question: should this change also stop adding a subscribed member's other, linked address (such as a home address when they subscribed with work) to the nonmembers?\n\nAnswers:\n- Leave linked addresses as they are: the home address still gets listed when they post from it, as today. The change covers only rejected and discarded posts.\n- Skip linked addresses too: the home address is no longer added when they post from it. It takes one more condition in the rule and a test.\n\nAdvice: none given beyond the reason it is out for now: \"I left it out because you asked about rejected and discarded posts, so tell me if you want it in.\"", "passage": "I could also skip linked addresses in this change.", "again": "", "quote": "I could also stop listing members' linked addresses in this change. It would take one more condition and a test, and their posts would be treated the same while they're subscribed. I left it out because you asked about rejected and discarded posts, so tell me if you want it in."}], "findings": []}
07:50:18 WRITER complete (0, 0, 289) 0.0164 === 1: Also stop listing members' linked addresses?
Should this change also stop adding a subscribed member's other, linked address (such as a home address when they subscribed with work) to the nonmembers?

I left it out because you asked about rejected and discarded posts, so tell me if you want it in.

<lf-options id="linked-addresses">
<lf-option id="linked-addresses-leave" label="Leave linked addresses as they are"><strong>Leave linked addresses as they are</strong> The home address still gets listed when they post from it, as today. The change covers only rejected and discarded posts.</lf-option>
<lf-option id="linked-addresses-skip" label="Skip linked addresses too"><strong>Skip linked addresses too</strong> The home address is no longer added when they post from it. It takes one more condition in the rule and a test.</lf-option>
</lf-options>
07:52:11 CHECK fork (137802, 202, 15) 0.0481 {"asks": [], "findings": []}
07:53:55 CHECK fork (169567, 431, 338) 0.0648 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster", "title": "Keep the name skip_refused_nonmembers?", "text": "Question: should the new per-list setting be called `skip_refused_nonmembers`, or would you like a different name?\n\nAnswers:\n- Keep `skip_refused_nonmembers`: I use that name when I build the plan.\n- Use another name: you tell me the name, and I put it in the plan and use it when I build.\n\nMy advice: \"I've called the setting `skip_refused_nonmembers`, and one switch covers both rejected and discarded posts.\"\n\nNothing else is needed to decide; the passage already gives the meaning of “refused” and why the name is hard to change later.", "passage": "If you'd prefer another, say so before I build.", "again": "", "quote": "The name is hard to change after a release, so tell me if you'd like a different one."}], "findings": []}
07:53:57 WRITER complete (0, 0, 271) 0.016 === 1: Keep the name skip_refused_nonmembers?
Should the new per-list setting be called `skip_refused_nonmembers`, or would you like a different name?

I've called the setting `skip_refused_nonmembers`, and one switch covers both rejected and discarded posts.

<lf-options id="skip-refused-name">
<lf-option id="skip-refused-name-keep" label="Keep skip_refused_nonmembers" recommended><strong>Keep <code>skip_refused_nonmembers</code></strong> I use that name when I build the plan.</lf-option>
<lf-option id="skip-refused-name-other" label="Use another name"><strong>Use another name</strong> Tell me the name in a reply, and I put it in the plan and use it when I build.</lf-option>
</lf-options>
07:57:56 CHECK fork (179564, 0, 15) 0.0605 {"asks": [], "findings": []}
07:59:43 CHECK fork (181790, 198, 15) 0.0621 {"asks": [], "findings": []}
