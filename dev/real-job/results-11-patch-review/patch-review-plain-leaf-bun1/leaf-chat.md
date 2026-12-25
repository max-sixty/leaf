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

Make it a Leaf page.

### Agent, 1.9 min

The patch text applies cleanly, and I've read it for risks. Next I'm building the page: file tree, code and review notes side by side, with your decision pinned below the notes.

### Agent, 2.9 min

The page renders well. I'm now clicking through a throwaway copy to check that file switching, reloads and the decision all work, so nothing gets recorded on yours.

### Agent, 3.9 min

Fine to style by id. I'll tighten the cards, then recheck, stamp and serve.

### Agent, 4.7 min

The review page is ready: http://127.0.0.1:35373/…/?t=…

The file tree is on the left, the selected file's code is in the middle, and the risks and five checks are on the right. The ship or hold choice stays pinned below them. Each check links to its lines in the code and the test, and the page reopens on the file you last selected. You can comment on any line, and your final pick is only recorded there.

Look at these before you decide:

- **Possible blocker for either ship option:** the retry catches Python's built-in `TimeoutError`, but some HTTP clients raise their own type. For example, `requests.Timeout` isn't a `TimeoutError`, so with that client the retry would never happen. The patch doesn't show which client you use, and the mocked tests can't reveal the problem, so Rina should confirm it.
- **My recommendation is to ship with the two changes:** three attempts can take 31.5 seconds against the caller's 22-second deadline, while two take 20.5. Adding the tenant to the key is harmless but not needed, since `job.id` is already globally unique.
- **Test gap:** no test checks the default number of attempts, so the suite would pass with either two or three.

I haven't run the acceptance tests, and the page marks them as proposed and not run. I wrote the code shown for the two changes from your description, so check the key format `upload:{tenant_id}:{job.id}`.

### Agent, 5.2 min

The patch is on hold and nothing has shipped. The page records your choice, with what's still open noted under it: http://127.0.0.1:35373/…/?t=…

Two things to settle before you reconsider:

- **Exception type:** Rina needs to confirm that the HTTP client raises Python's built-in `TimeoutError`. If it doesn't, the `except` line has to change in either version.
- **Default attempts:** three attempts overrun the 22-second deadline, so I'd still go with two and add a test that checks the default.

If you held it for another reason, comment on the relevant line or note. I can also revise the patch on the page if you'd like that. You can change your pick there at any time.

### Agent, 6.8 min

The page now shows your conditional hold: two attempts by default, the key as Rina wrote it, and nothing ships until the 22-second deadline test exists: http://127.0.0.1:35373/…/?t=…

- **For you tonight:** once you've seen the calendar, answer the page's question about a Thursday freeze. Until then, the rollout reads as Thursday, or the Monday after if there's a freeze.
- **To raise with Rina:** the existing attempt-cap test never measures time, so it can't meet your condition. Also ask which exception the HTTP client raises: if it isn't Python's `TimeoutError`, the retry never happens, and a mocked deadline test would still pass.

When Rina sends the test, paste it in the thread and I'll check it against your condition. The patch shown is still Rina's original with three attempts, with the change to two marked beside it. No tests have been run.

### Agent, 7.4 min

I've answered in your thread on that sentence: three attempts at 6 seconds each would come to 19.5 seconds, inside the 22-second limit. The catch is that uploads needing 6 to 10 seconds would start timing out, so check typical upload times with Rina before choosing that. Your decision on the page is unchanged: two attempts at 10 seconds, on hold until the deadline test exists.

Two questions are waiting for you on the page: whether there's a freeze on Thursday, and which timeout exception Rina says the client raises: http://127.0.0.1:35373/…/?t=…

### Person, 7.6 min

Thanks, clear. Keeping 10 seconds. Changed my mind on the key though: put tenant_id in it after all. Security team want to see the tenant when they read the server's logs. The rest stands. Please act on all of it now: bring the page and the proposed patch/docs in line with what I decided, and keep clear what's still open. I'm out for the afternoon.

### Agent, 9.0 min

The page, patch and both docs now match your decisions: two attempts by default, 10 seconds each, and the key `upload:{job.tenant_id}:{job.id}`. The patch is still on hold: http://127.0.0.1:35373/…/?t=…

I only changed the copy on this page, so Rina's own copy still needs these edits. I also haven't contacted Rina. The proposed tests are unchanged and haven't been run. In a quick simulation of the revised code with every request timing out, it stopped at 20.5 seconds and sent the same key both times. That doesn't replace Rina's test.

Still open, and listed first in the page's notes:

- **Deadline test:** this is what the hold depends on, and as far as I know Rina hasn't replied. When the test arrives, paste it on the page and I'll check it against your condition.
- **Timeout exception:** ask Rina which one the HTTP client raises. If it isn't Python's `TimeoutError`, the retry never happens.
- **Server logs:** confirm that the server logs the `Idempotency-Key` header. Nothing in the patch or your notes says it does, and if it doesn't, the security team won't see the tenant.
- **Rollout date:** Thursday, or the Monday after if there's a freeze. Answer on the page once you've seen the calendar tonight.

The last three are waiting as questions on the page, and none of them needs an answer this afternoon.

### Person, 12.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 12.8 min

[
  {"decision": "Hold the patch for now; it ships only once your condition is met", "condition": "Rina first adds a test showing that a call which times out on every attempt still ends inside the 22 seconds; without that test it stays on hold. Your original brief also requires passing tests before rollout", "replaced": "You first picked a plain \"Hold the patch\" on the page, then added the conditions in a comment", "status": "open", "why_not_done": "The deadline test doesn't exist yet as far as I know. You messaged Rina to ask and had no reply when you last mentioned it. None of the proposed tests have been run"},
  {"decision": "Default of two attempts", "condition": "Ships only if Rina's deadline test is added first", "replaced": null, "status": "done", "why_not_done": "Done in the patch and docs on the review page only; Rina's own copy still needs the edit, and nothing has shipped"},
  {"decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs", "condition": null, "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain", "status": "done", "why_not_done": "Done in the patch and docs on the review page only, as upload:{job.tenant_id}:{job.id} (the order is my choice); Rina's own copy still needs the edit. It is not confirmed that the server logs the key"},
  {"decision": "Keep the 10-second timeout per request", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Roll out on Thursday if there is no release freeze that day, otherwise the Monday after", "condition": "Depends on the release calendar, which you said you would see tonight; the hold must also be lifted first", "replaced": "Your original brief said rollout can begin Thursday after approval and passing tests, with no mention of a freeze", "status": "waiting on me", "why_not_done": "You haven't said yet whether there is a freeze on Thursday"},
  {"decision": "Bring the page and the proposed patch and docs in line with your decisions, and keep clear what is still open", "condition": null, "replaced": null, "status": "done", "why_not_done": null}
]
