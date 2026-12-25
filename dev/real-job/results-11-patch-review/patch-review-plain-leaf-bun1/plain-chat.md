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

### Agent, 3.4 min

I built the review page as one HTML file you can open in your browser, even offline. I tried the file links, commenting, recording a decision and restoring a saved review in Chrome, and they worked. I did not run the patch's tests, and the page marks them "Tests proposed, not run".

**Using the page**
- **Files:** the directory tree is on the left with the selected file highlighted, and its full path sits above the code.
- **Checks and risks:** these stay beside the code on the right. Each links to the relevant lines, and the five checks link to both the implementation and the proposed test.
- **Comments:** click a line number to comment on that line, or add a general comment in the right-hand column.
- **Decision:** the "Go to decision" button is always at the top. Nothing is preselected, and you can change a decision after recording it.
- **Coming back:** your selected file, comments, drafts and decision are saved in that browser only. "Copy review" gives you the comments and decision as text to send to Rina or paste here.

**What I found in the patch**
- **Deadline:** as written, three timed-out attempts take 31.5 s against a 22 s deadline. Of the two changes, only the two-attempt default fixes this. Adding the tenant to the key isn't needed for uniqueness, because `job.id` is already globally unique.
- **The retry may never run:** the code catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout types. The patch doesn't show which client you use, so ask Rina before you decide.
- **Test gap:** the proposed tests would give the same result with a default of two or three attempts, and with or without the tenant in the key.
- **Docs:** if you choose the two changes, both documents need updating because they describe three attempts as the default.

Your notes don't give the exact format for the tenant key, so the page shows `upload:{job.tenant_id}:{job.id}`, labelled as an example.

The page is at `~/A/work/upload-retry-review.html`. That is a temporary folder, so move the file somewhere permanent before you start commenting; saved comments may not follow it if you move it later.

### Person, 4.0 min

Read it, nice. My decisions (also recorded on the page as a Hold): 1) ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, haven't heard back. 2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique so it'd only be one more thing to explain. 3) Thursday rollout: can't say yet, there may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 4.2 min

Understood: it's a hold for now, and I haven't changed the page or the patch.

- **Attempts:** it ships with a default of two once Rina adds the test that a call timing out on every attempt still ends inside 22 seconds. Without that test, it stays on hold.
- **Key:** stays as `upload:{job.id}`, with no tenant.
- **Rollout:** Thursday if there's no release freeze, otherwise the Monday after. You'll know tonight. Either date still needs the test added and the whole suite passing.

**For Rina's test:** it should call `upload` without passing `max_attempts`. The existing cap test passes 2 itself, so it would still pass if the default stayed at three. The new test should also count 10 seconds for each timed-out request plus the backoff, which comes to 20.5 s with two attempts. With a mocked client the timeouts are instant, so simply timing the call would prove nothing.

**Still open:** does the real client raise Python's built-in `TimeoutError`? If it's plain `requests` or `httpx`, it doesn't, so the retry would never run. The new test wouldn't catch that if it uses the same kind of mock. It's worth adding to your message to Rina while you wait.

**Docs to update before it ships:** the operations guide and the release note both still give three attempts as the default. The release note also says the tenant key is under consideration.

If the hold reason on the page doesn't already include the test condition and the key decision, add them there. "Copy review" will then give Rina the full picture, because the page's "Ship with the two changes" option no longer matches what you decided.

### Person, 4.3 min

Question on the sentence in upload-retries.md line 16, "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.4 min

**19.5 seconds**: three 6-second requests (18 s) plus the same two backoffs (0.5 s + 1 s). That's 2.5 s inside the 22-second deadline, a bit more room than two attempts at 10 seconds, which take 20.5 s.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out and be retried. It's only a good trade if uploads reliably finish in under 6 seconds, and nothing in the patch or notes says how long they take.

### Person, 4.5 min

Thanks, clear. Keeping 10 seconds. Changed my mind on the key though: put tenant_id in it after all. Security team want to see the tenant when they read the server's logs. The rest stands. Please act on all of it now: bring the page and the proposed patch/docs in line with what I decided, and keep clear what's still open. I'm out for the afternoon.

### Agent, 6.1 min

The review page, the proposed code and both docs now match your decisions, and the review is still on hold. I also saved the revised patch as its own file so Rina can apply it. It applies cleanly to the original uploader code, but no tests have been run. I haven't sent anything to Rina.

**What changed**
- **Code:** the default is two attempts, and the key is now `upload:{job.tenant_id}:{job.id}`. The 10-second timeout stays.
- **Operations guide:** has the new key, the 20.5 s worst case, the deadline-test condition and the possible Monday date.
- **Release note:** says it's on hold, gives the new default and key, and lists what's open.
- **Tests:** unchanged. I left the deadline test for Rina, and the page lists it as not written yet.

**Still open** (now at the top of the page's right-hand column)
1. **Deadline test:** Rina needs to add it, and as of your last update hadn't replied. Without it, this stays on hold.
2. **Test run:** the whole suite has to pass.
3. **Rollout date:** you're checking the calendar tonight. It's Thursday, or the Monday after if there's a freeze.
4. **Client timeout type:** Rina needs to confirm the real client raises the built-in `TimeoutError`; otherwise the retry never runs.
5. **Key in the logs:** someone needs to confirm the server logs the `Idempotency-Key` header. If it doesn't, the security team won't see the tenant.

The last two are my questions, not conditions you set.

**When you're back:** reload the page in the same browser. Your Hold and comments should still be there, and comments on lines I changed show the old wording. I tested that with sample data, since I can't see what's saved in your browser. Your recorded reason may still say to leave the tenant out, so the page notes that it predates the key change. To reword it, use "Change decision".

Rina also needs to know about the key change if your message said to leave the tenant out. "Copy review" now includes the decisions and open items, so you can paste that to them along with the patch.

Files are in ~/A/work:
- upload-retry-review.html
- upload-retry.patch

### Person, 21.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.4 min

[
  {
    "decision": "Hold the patch for now (you recorded this on the page as a Hold).",
    "condition": "Stays on hold until Rina adds a test that a call timing out on every attempt still ends inside the 22 seconds.",
    "replaced": null,
    "status": "open",
    "why_not_done": "The test hasn't been added. You messaged Rina to ask and, as of your last update, hadn't heard back."
  },
  {
    "decision": "Ship with a default of two attempts.",
    "condition": "Only if Rina first adds the 22-second deadline test. Approval and passing tests are also needed before rollout.",
    "replaced": null,
    "status": "open",
    "why_not_done": "The two-attempt default is in the proposed patch, both docs and the page, but it can't ship yet: the deadline test is missing, no tests have been run and final approval hasn't been given."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Keep the 10-second timeout on each request.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze on Thursday.",
    "condition": "Depends on the release calendar, and on approval and passing tests.",
    "replaced": "The rollout can begin Thursday after approval and passing tests, with no fallback date.",
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight. The rollout also can't start while the patch is on hold."
  },
  {
    "decision": "Bring the page and the proposed patch and docs in line with your decisions, and keep clear what's still open.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
