08:49:00 CHECK fork (113286, 284, 15) 0.0416 {"asks": [], "findings": []}
08:52:05 CHECK fork (118917, 0, 15) 0.0418 {"asks": [], "findings": []}
08:54:11 CHECK fork (133897, 0, 15) 0.0448 {"asks": [], "findings": []}
08:56:57 CHECK fork (170061, 0, 15) 0.0553 {"asks": [], "findings": []}
09:04:11 CHECK fork (194722, 0, 1022) 0.0812 {"asks": [{"page": "~/A~/state/leaf/pages/mailman-nonmember-registration", "title": "Start step 2, storing the setting?", "text": "Question: shall I start step 2, which adds the omit_refused_nonmembers setting to every list, turned off, with its database migration? Step 1 is built and uncommitted, and I've stopped there as you asked.\n\nAnswers:\n- Start step 2: I build the column, the off default for new lists, the migration and their tests, then stop and leave it uncommitted. Nothing reads the setting yet, so no list behaves differently.\n- Hold off: the code stays as it is after step 1 while you look over the diff.\n\nAdvice: none given.\n\nAlso relevant: I would test the migration on SQLite only; PostgreSQL and MySQL need your CI or a server I can use.", "passage": "Steps 2 to 5 wait for you to start them.", "again": "", "quote": "Step 2, storing the setting with its database migration, is next when you tell me to start it."}], "findings": [{"kind": "stale", "page": "~/A~/state/leaf/pages/mailman-nonmember-registration", "summary": "The setting section still presents the name omit_refused_nonmembers as a proposal, but the user approved it when starting step 1.", "quote": "the name omit_refused_nonmembers and the optional PUT are fine", "edit": {"words": "I'd call it", "replacement": "It's called"}}, {"kind": "stale", "page": "~/A~/state/leaf/pages/mailman-nonmember-registration", "summary": "The risk about full PUT requests still presents making the setting optional as a proposal, but the user approved it when starting step 1.", "quote": "the name omit_refused_nonmembers and the optional PUT are fine", "edit": {"words": "I'd make this setting optional there, so those scripts keep working.", "replacement": "As agreed, this setting will be optional there, so those scripts keep working."}}]}
09:04:13 WRITER complete (0, 0, 307) 0.0169 === 1: Start step 2, storing the setting?
Step 1 is built and uncommitted, and I've stopped there as you asked.

Shall I start step 2? It adds the `omit_refused_nonmembers` setting to every list, turned off, with its database migration.

I would test the migration on SQLite only; PostgreSQL and MySQL need your CI or a server I can use.

<lf-options id="start-step-2">
<lf-option id="start-step-2-start" label="Start step 2"><strong>Start step 2</strong> I build the column, the off default for new lists, the migration and their tests, then stop and leave it uncommitted. Nothing reads the setting yet, so no list behaves differently.</lf-option>
<lf-option id="start-step-2-hold" label="Hold off"><strong>Hold off</strong> The code stays as it is after step 1 while you look over the diff.</lf-option>
</lf-options>
