07:21:00 CHECK fork (122398, 305, 15) 0.0435 {"asks": [], "findings": []}
07:24:29 CHECK fork (131160, 0, 15) 0.0444 {"asks": [], "findings": []}
07:26:11 CHECK fork (134793, 250, 15) 0.0462 {"asks": [], "findings": []}
07:34:43 CHECK fork (207250, 525, 380) 0.0721 {"asks": [{"page": "~/A~/state/leaf/pages/mailman-nonmember-plan", "title": "Start step 1, adding the setting?", "text": "Question: shall I start building step 1, which adds the per-list setting, off for every existing and new list, with a database migration and tests? Nothing uses the setting yet after this step, so nobody sees a difference.\n\nAnswers:\n- Start step 1: I build it with its tests, run the full test suite and leave it uncommitted for review.\n- Hold off: nothing is built and the plan stays as it is.\n\nAdvice: none given.\n\nAlso relevant: the setting is named `omit_refused_nonmembers`. \"If you'd like another name, tell me before step 1, because it's awkward to change once scripts use it.\" Starting without another name keeps this one. The database change has only been tried on SQLite, not PostgreSQL or MySQL.", "passage": "I'll start on step 1 when you tell me to.", "again": "", "quote": "To begin, tell me to start step 1."}], "findings": []}
07:34:46 WRITER complete (0, 0, 335) 0.0175 === 1: Start step 1, adding the setting?
Shall I start building step 1? It adds the per-list setting, off for every existing and new list, with a database migration and tests. Nothing uses the setting yet after this step, so nobody sees a difference.

- **Name:** the setting is `omit_refused_nonmembers`. If you'd like another name, tell me before step 1, because it's awkward to change once scripts use it. Starting without another name keeps this one.
- **Databases:** the database change has only been tried on SQLite, not PostgreSQL or MySQL.

<lf-options id="start-step-1">
<lf-option id="start-step-1-build" label="Start step 1"><strong>Start step 1</strong> I build it with its tests, run the full test suite and leave it uncommitted for review.</lf-option>
<lf-option id="start-step-1-hold" label="Hold off"><strong>Hold off</strong> Nothing is built and the plan stays as it is.</lf-option>
</lf-options>
07:37:49 CHECK fork (224498, 317, 15) 0.0687 {"asks": [], "findings": []}
07:38:58 CHECK fork (227289, 0, 15) 0.0678 {"asks": [], "findings": []}
