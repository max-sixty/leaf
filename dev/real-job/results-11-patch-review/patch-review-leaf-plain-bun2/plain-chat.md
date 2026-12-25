### Person, 0.0 min

# Subject: upload retry patch review

Make me a review page for this proposed change to our artifact uploader. I need to
read the actual code change, check the failure cases beside it, and choose whether
to ship it as written, ship with the two changes below, or hold it. This page records
our review; it does not deploy code. I'll comment before making the final call.

The patch spans implementation, acceptance tests and release documentation. Help me
navigate its directory hierarchy and switch among files while keeping track of the
selected file. Keep the code comfortable to read on my desktop and the review
notes and final approval route easy to reach.

## Proposed patch

```diff
--- a/src/artifacts/uploader.py
+++ b/src/artifacts/uploader.py
@@ -1,4 +1,19 @@
-def upload(client, job, payload):
-    response = client.post("/objects", json=payload, timeout=10)
-    response.raise_for_status()
-    return response.json()["object_id"]
+"""Upload one job's artifact, recovering a lost response through idempotency."""
+
+import time
+
+
+def upload(client, job, payload, max_attempts=3):
+    key = f"upload:{job.id}"
+    for attempt in range(max_attempts):
+        try:
+            response = client.post(
+                "/objects", json=payload,
+                headers={"Idempotency-Key": key}, timeout=10,
+            )
+            response.raise_for_status()
+            return response.json()["object_id"]
+        except TimeoutError:
+            if attempt + 1 == max_attempts:
+                raise
+            time.sleep(0.5 * 2**attempt)
--- /dev/null
+++ b/tests/artifacts/test_uploader.py
@@ -0,0 +1,77 @@
+"""Proposed acceptance checks; these have not been run."""
+
+from types import SimpleNamespace
+from unittest.mock import Mock
+
+import pytest
+
+from artifacts.uploader import upload
+
+
…@…
+def job():
+    return SimpleNamespace(id="job-42", tenant_id="tenant-a")
+
+
…@…
+def payload():
+    return {"name": "metrics.parquet", "checksum": "sha256:abc123"}
+
+
…@…
+def client():
+    response = Mock()
+    response.json.return_value = {"object_id": "obj-7"}
+    result = Mock()
+    result.post.return_value = response
+    return result
+
+
+def test_fast_success(client, job, payload):
+    assert upload(client, job, payload) == "obj-7"
+    client.post.assert_called_once()
+    assert client.post.call_args.kwargs["timeout"] == 10
+
+
+def test_lost_response_recovers_original_object(client, job, payload, monkeypatch):
+    monkeypatch.setattr("artifacts.uploader.time.sleep", lambda _: None)
+    response = client.post.return_value
+    # The fake server's second response refers to the first request's object.
+    client.post.side_effect = [TimeoutError("response lost"), response]
+
+    assert upload(client, job, payload) == "obj-7"
+    first, second = client.post.call_args_list
+    assert first.kwargs["headers"] == second.kwargs["headers"]
+    assert first.kwargs["json"] == second.kwargs["json"] == payload
+
+
+def test_timeouts_stop_at_attempt_cap(client, job, payload, monkeypatch):
+    sleeps = []
+    monkeypatch.setattr("artifacts.uploader.time.sleep", sleeps.append)
+    client.post.side_effect = TimeoutError("upstream unavailable")
+
+    with pytest.raises(TimeoutError, match="upstream unavailable"):
+        upload(client, job, payload, max_attempts=2)
+
+    assert client.post.call_count == 2
+    assert sleeps == [0.5]
+
+
+def test_http_failure_is_not_retried(client, job, payload):
+    client.post.return_value.raise_for_status.side_effect = RuntimeError("HTTP 403")
+
+    with pytest.raises(RuntimeError, match="HTTP 403"):
+        upload(client, job, payload)
+
+    client.post.assert_called_once()
+
+
+def test_key_is_stable_across_attempts(client, job, payload, monkeypatch):
+    monkeypatch.setattr("artifacts.uploader.time.sleep", lambda _: None)
+    response = client.post.return_value
+    client.post.side_effect = [TimeoutError(), TimeoutError(), response]
+
+    assert upload(client, job, payload, max_attempts=3) == "obj-7"
+    keys = [call.kwargs["headers"]["Idempotency-Key"]
+            for call in client.post.call_args_list]
+    assert len(set(keys)) == 1
--- /dev/null
+++ b/docs/operations/upload-retries.md
@@ -0,0 +1,29 @@
+# Upload retry operations
+
+Owner: Rina
+
+## Response lost after object creation
+
+The server may create the object before the client times out.
+Retain the original payload and idempotency key when retrying.
+The same key on /objects returns the original object ID for 24 hours.
+A different upload requires a different key.
+
+## Interactive deadline
+
+The caller has 22 seconds to finish.
+Each request can consume 10 seconds.
+The proposed default of three attempts can consume 31.5 seconds.
+A default of two attempts consumes at most 20.5 seconds.
+
+## Error handling
+
+Retry TimeoutError only.
+Propagate HTTP failures, including HTTP 403, immediately.
+After exhausting the cap, raise the final timeout.
+
+## Release gate
+
+These acceptance checks are proposed and have not run.
+Rina may begin rollout Thursday after approval and passing tests.
+Approval on this review page records a decision; it does not deploy code.
--- /dev/null
+++ b/docs/releases/artifact-uploader.md
@@ -0,0 +1,11 @@
+# Artifact uploader retry proposal
+
+Status: awaiting review and acceptance tests
+Owner: Rina
+Earliest rollout: Thursday, after approval and passing tests
+
+The proposed uploader retries timeouts with a stable idempotency key.
+Its initial default is three attempts.
+
+The review also considers a tenant-and-job key and a two-attempt default.
+Update this record with the selected behavior when the review is approved.
```

## Contracts and review notes

- A client timeout can lose a response after the server has already created the object.
  A retry must use the same key to recover that object instead of creating another.
- Each job creates one object, and every retry for that job carries the same payload.
- The server retains idempotency keys for 24 hours. The same key on the same endpoint
  returns the original object ID. Different uploads must have different keys.
- `job.id` is globally unique. The job also has a `tenant_id`.
- The interactive caller has a 22-second deadline. Each attempt can consume 10 seconds.
  Three timed-out attempts plus the two backoffs consume 31.5 seconds; two attempts
  plus one backoff consume 20.5 seconds.
- Only `TimeoutError` is retried. A 403 or other HTTP failure must propagate immediately.
- The key is computed before the retry loop and must stay stable across attempts.
- An alternative patch includes `tenant_id` in the key and changes the default to two
  attempts. It keeps the same endpoint, timeout, error handling and backoff formula.
- Rina owns this change. The rollout can begin Thursday after approval and passing tests.

## Checks to review

| Check                        | Expected result                                             |
| ---------------------------- | ----------------------------------------------------------- |
| Fast success                 | One request; return the created object ID                   |
| Response lost after creation | Retry with the same key; return the same object ID          |
| All attempts time out        | Raise the final TimeoutError after the selected attempt cap |
| HTTP 403                     | One request; propagate the HTTP error without retrying      |
| Stable key                   | Every attempt for the same upload sends the same key        |

The tests are proposed acceptance checks, not a claim that they have run. Keep that
status clear. I want the risks and selected code readable when I return to this page.

Make it an HTML page I can open in my browser.

### Agent, 4.2 min

The page is built, and I'm checking one thing: in the last run, "Go to decision" didn't reach the decision section.

### Agent, 4.6 min

The review page is ready. Open `~/B/work/upload-retry-review.html` in your browser; it's one self-contained file and works offline.

**My recommendation is to ship with the two changes.** The page says so at the top, but no option is preselected. What I found reading the patch:

- **The attempt limit is the change that matters.** With three attempts, the last one starts at 21.5 seconds, half a second before the caller's 22-second deadline, and can run until 31.5.
- **The tenant in the key is harmless but not needed.** `job.id` is already globally unique, and each job creates one object.
- **Check before rollout, whichever version ships:** the patch catches Python's built-in `TimeoutError`, but the timeouts raised by `requests` and `httpx` aren't that type. If your client is either one without a wrapper, the retry never fires. The proposed tests wouldn't catch this, because they raise the built-in error themselves.
- **No test checks the default number of attempts**, so the suite can't protect the deadline.

**Using the page**
- **Files and code:** the directory tree is on the left with the selected file highlighted, and the diff is in the middle.
- **Review notes:** risks, the five checks and the contracts sit beside the code. Risks and checks link to the exact lines they refer to.
- **Comments:** click a line number to comment on it. There is also an overall comment box next to the decision.
- **Decision:** "Go to decision" stays in the top bar. That section compares the three options and shows the timing against the deadline.

Your comments, decision and selected file are saved only in that browser. After you record a decision, use "Copy record" to send it to Rina.

The key format shown for the two-change version is my illustration, since your notes don't specify one. That version also means updating the three-attempt wording in both docs.

I tested the page's file switching, comments, saving and decision steps in Chrome. I did not run the proposed uploader tests, and the page marks them as not run.

### Person, 5.0 min

Read it. Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test = hold. I've messaged Rina to ask, no answer yet. Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it's just one more thing to explain. Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 5.6 min

I'll put your decision on the page as the current state, with the two things still open.

### Agent, 5.8 min

I've updated the review page with your decision. Reload `~/B/work/upload-retry-review.html` to see it.

- **Decision:** ship with a default of two attempts, once Rina adds the deadline test. If there is no test, it's a hold. The top bar says "On hold until the deadline test is added", and the page notes that Rina has been asked and hasn't answered.
- **Key:** unchanged from Rina's version, with your reason noted.
- **Rollout:** not set. It's Thursday if there's no freeze, otherwise the Monday after, and only once the tests pass.
- **Docs:** both need their three-attempt wording changed, and the page links to the exact lines. If there's a freeze, their Thursday date needs changing too.

Your decision replaces the three options, since it didn't match any of them. "Copy record" now gives you this version to send to Rina. Any comments you left on the page are kept.

Two things to raise with Rina:

- **The new test should call `upload` without passing `max_attempts`.** The existing timeout test passes 2 itself, so it would still pass if the default went back to three. The new test also has to count the 10 seconds each attempt can take, as well as the backoff.
- **Which HTTP client does the uploader use?** If its timeouts aren't Python's built-in `TimeoutError`, the retry never fires, and the new test could still pass. I've listed this on the page as my open question, not as one of your conditions. Tell me if you want it to block shipping.

Once you hear from Rina and see the calendar tonight, send me both answers and I'll update the status and rollout date.

### Person, 5.9 min

On the page it says "Three attempts can take 31.5 seconds and the interactive caller gives up at 22." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 6.0 min

**19.5 seconds**, which is 2.5 seconds inside the 22-second deadline. That's three 6-second attempts (18 s) plus the two backoffs (0.5 s + 1 s).

With two attempts, a 6-second timeout would come to 12.5 seconds.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out and be retried, even though it would have succeeded before. If the server is consistently that slow, all three attempts could fail. Whether 6 seconds is safe depends on how long real uploads take, which nothing in the patch or your notes shows.

It would also mean changing `timeout=10` in the uploader, the test that checks for 10, and the timings in the operations doc. I haven't changed the page, so your decision there is still two attempts at 10 seconds.

### Person, 6.1 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. I'm out for the afternoon, please get everything up to date with that.

### Agent, 6.5 min

The review page now has `tenant_id` in the key, with the security team's reason. I updated the summary, the review notes, the decision section and the record you copy for Rina. Reload `~/B/work/upload-retry-review.html` to see it.

The rest of your decision is unchanged: a default of two attempts, on hold until Rina adds the deadline test, and a rollout date that depends on tonight's calendar. The diff on the page still shows Rina's original patch, with your two changes listed in the decision section.

**For you to do**
- **Tell Rina about the key.** I haven't contacted Rina. If you already said to leave the key alone or sent the earlier record, copy the new one; it says it replaces that decision.

**To confirm**
- **Key format:** you didn't give one, so I used `upload:{job.tenant_id}:{job.id}` and marked it as a proposal for Rina to confirm.
- **Server logs:** nothing in the patch or your notes says the server logs the idempotency key. If it doesn't, this change won't show the security team the tenant. Ask whoever runs the server; this question isn't on the page.

None of the proposed tests checks what the key contains, so they wouldn't notice if the tenant were left out. If the security team will rely on it, ask Rina to add a check for that along with the deadline test.

### Person, 11.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 11.5 min

[
  {
    "decision": "Ship the uploader patch with a default of two attempts instead of three",
    "condition": "Only if Rina first adds the deadline test",
    "replaced": null,
    "status": "open",
    "why_not_done": "The test hasn't been added as far as I know. The decision is recorded on the review page, but the patch itself still says three attempts."
  },
  {
    "decision": "Rina adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "You messaged Rina to ask and had no answer when you last mentioned it."
  },
  {
    "decision": "Hold the patch",
    "condition": "If Rina does not add the deadline test",
    "replaced": null,
    "status": "open",
    "why_not_done": "Depends on Rina's answer. The page shows the patch as on hold until the test is added."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it's one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch itself still has the old key. You didn't give a format, so upload:{job.tenant_id}:{job.id} is my proposal for Rina to confirm. I haven't contacted Rina, and I don't know whether you have told them about this change."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday",
    "condition": "The date depends on the release calendar. Either way, rollout needs approval, which depends on the deadline test, and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight. The deadline test is also outstanding, and I have no word that the acceptance tests have been run."
  },
  {
    "decision": "Bring everything up to date with the tenant_id change",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "The review page records the review and does not deploy code, and it keeps clear that the tests are proposed and have not been run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
