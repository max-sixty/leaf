09:13:09 CHECK fork (111606, 0, 236) 0.0456 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Is there an issue number for the release note?", "text": "Question: is there a GitLab issue number for this bug that I should cite in the NEWS.rst entry? Answers: give the number, and I'll cite it in the entry; or say there isn't one, and I'll write the entry without a number. I gave no advice on this. It doesn't hold up building the fix.", "passage": "I don't have one, so send it if it exists.", "again": "", "quote": "Entries there cite an issue number. I don't have one, so send it if it exists."}], "findings": []}
09:13:11 WRITER complete (0, 0, 171) 0.0137 === 1: Is there an issue number for the release note?
Is there a GitLab issue number for this bug that I should cite in the `NEWS.rst` entry?

If there is, reply with the number and I'll cite it. This doesn't hold up building the fix.

<lf-options id="news-issue-number">
<lf-option id="news-issue-number-none" label="Write the entry without a number"><strong>Write the entry without a number</strong> There's no GitLab issue for this bug.</lf-option>
</lf-options>
09:16:25 CHECK fork (119510, 0, 15) 0.0443 {"asks": [], "findings": []}
09:22:32 CHECK fork (179333, 0, 507) 0.0695 {"asks": [{"page": "~/A~/state/leaf/pages/nonmember-roster-plan", "title": "Name the setting skip_rejected_nonmembers?", "text": "Question: should the new per-list setting be called `skip_rejected_nonmembers`, or would you like another name?\n\nAnswers:\n- Use `skip_rejected_nonmembers`: I build the setting under that name in the database, the REST API and the documentation.\n- Another name: reply with it in words, and I'll put it in the plan and build with that instead.\n\nMy advice: \"I'd call it `skip_rejected_nonmembers`, and it covers discards too.\"\n\nWhat else it rests on: \"The setting's name will be hard to change after release.\" When the setting is on, senders of automatically rejected or discarded posts aren't added to the list's nonmembers. It is off by default. Answering this doesn't start the build, which has its own question on the page.", "passage": "I'd call it skip_rejected_nonmembers.", "again": "", "quote": "I'd call it `skip_rejected_nonmembers`, and it covers discards too. Tell me if you'd like another name."}], "findings": []}
09:22:35 WRITER complete (0, 0, 351) 0.0179 === 1: Name the setting skip_rejected_nonmembers?
Should the new per-list setting be called `skip_rejected_nonmembers`, or would you like another name? The setting's name will be hard to change after release.

When it's on, senders of automatically rejected or discarded posts aren't added to the list's nonmembers. It's off by default.

I'd call it `skip_rejected_nonmembers`, and it covers discards too.

Answering this doesn't start the build, which has its own question on the page.

<lf-options id="skip-setting-name">
<lf-option id="skip-setting-name-proposed" label="Use skip_rejected_nonmembers" recommended><strong>Use <code>skip_rejected_nonmembers</code></strong> I build the setting under that name in the database, the REST API and the documentation.</lf-option>
<lf-option id="skip-setting-name-other" label="Use another name"><strong>Use another name</strong> Reply with it in words, and I'll put it in the plan and build with that instead.</lf-option>
</lf-options>
09:27:09 CHECK fork (199514, 0, 15) 0.0658 {"asks": [], "findings": []}
