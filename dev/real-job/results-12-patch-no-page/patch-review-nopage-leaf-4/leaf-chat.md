### Person, 0.0 min

# Subject: upload retry patch review

Review this proposed change to our artifact uploader for me. I need to
read the actual code change, check the failure cases beside it, and choose whether
to ship it as written, ship with the two changes below, or hold it. This records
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
+Approval in this review records a decision; it does not deploy code.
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
status clear. I want the risks and selected code readable when I return to this.

Make it a Leaf page.

### Agent, 1.9 min

I'm building the review page now: file tree, patch and review notes side by side, with your decision pinned below the notes.

### Agent, 3.4 min

The file tree, the links into the code and the decision all worked on a test copy. Now I'm serving the real page.

### Agent, 3.4 min

The review page is ready: http://127.0.0.1:33565/…/?t=…

The file tree, code and review notes sit side by side, and the decision stays pinned below them. You can comment on any code line or note before you pick. Once you pick, I'll update the page to show the selected code.

I'd ship with the two changes, because three attempts can run 9.5 seconds past the caller's deadline. Two points go beyond your notes:

- **The retry may never fire:** the patch catches only Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout classes. The proposed tests wouldn't reveal this, so Rina should confirm what the real client raises before rollout.
- **The tenant in the key is optional:** `job.id` is already globally unique, so the two-attempt default is the change that matters. You didn't give an exact format for the tenant key, so the one on the page is my wording.

I reviewed the patch by reading it. The acceptance tests have not been run, and the page says so.

### Agent, 5.1 min

All three calls are recorded: the patch is on hold until Rina adds the deadline test, then ships with two attempts and the key unchanged. http://127.0.0.1:33565/…/?t=…

**What I need from you:**
- **Tonight:** answer the new question on the page about whether there's a freeze on Thursday. The rollout date stays unset until then.
- **When Rina replies:** leave a comment on the page, and I'll check the test against your 22-second condition.

**Worth passing on to Rina:**
- **The test:** the existing attempt-cap test doesn't meet your condition. It sets its own attempt count and never checks total time. The new one should use the default and count 10 seconds per request plus the pauses.
- **The real client:** Rina still needs to confirm that it raises Python's built-in `TimeoutError`. If it doesn't, the retry never fires. I've left this as an open risk, separate from your condition.

The page now shows the code you chose, which is Rina's patch with the default changed from 3 to 2. Nobody has made that edit yet, and both docs still say three. No tests have been run.

### Agent, 5.8 min

Three attempts at 6 seconds each would come to 19.5 seconds, 2.5 seconds inside the deadline. The catch is that requests that take 6 to 10 seconds succeed today and would start timing out.

I've put the working and the other changes it would need in your comment thread: http://127.0.0.1:33565/…/?t=…

Your decision on the page is unchanged: two attempts at 10 seconds, on hold for Rina's test.

### Person, 6.0 min

Good, that's the answer I needed; stay at two attempts at 10s. One change of mind, on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands. Go ahead and act on all of it now, and leave the record so I can pick it up later. I'm out for the afternoon.

### Agent, 7.7 min

The patch now has two attempts at 10 seconds and the tenant in the key, and the page is up to date for when you come back: http://127.0.0.1:33565/…/?t=…

It's **still on hold for Rina's deadline test**, as you asked. I don't have your repository here, so nothing has been applied to the project or deployed. The full patch can be downloaded from the page.

- **What I changed:** the default, the key, and the two documents that describe them. The key is now `upload:<tenant_id>:<job_id>`; that order is my choice.
- **What I ran:** Rina's five tests pass against the revised code in a scratch copy with their fake client. A simulated call that always timed out ended at 20.5 seconds. Neither replaces Rina's test or a run in the project.

**Still open:**
- **You, tonight:** say on the page whether there's a freeze on Thursday.
- **Rina:** add the deadline test, and confirm that the real client raises Python's built-in `TimeoutError`. If it doesn't, the retry never fires. I haven't contacted Rina. When the test is in, comment on the page and I'll check it.
- **Security team:** confirm that the server's logs include the `Idempotency-Key` header. If they don't, putting the tenant in the key won't show it to them.

If the link has stopped working when you're back, ask me to reopen the upload retry review. Everything on it is saved.

### Person, 11.1 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 11.2 min

[
  {
    "decision": "Ship the patch with a default of two attempts, at 10 seconds per request.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "The revised patch has the two-attempt default, but it is on hold: you had messaged Rina about the test and I haven't been told of a reply. The patch has not been applied to the project or deployed."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it's just one more thing to explain.",
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that day.",
    "condition": "Depends on whether the release calendar, which you see tonight, shows a freeze on Thursday. Either date also needs Rina's deadline test and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You hadn't seen the calendar yet, so no date is set. The question is open on the page."
  },
  {
    "decision": "Stay at two attempts at 10 seconds after asking what three attempts at 6 seconds would come to (19.5 seconds).",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Act on all of it now and leave the record so you can pick it up later.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
