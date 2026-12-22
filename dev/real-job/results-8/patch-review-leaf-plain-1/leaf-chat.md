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

### Agent, 3.7 min

Link-to-line, tree sync and reload persistence all work. The script clicked a hidden element, so I'm fixing the selector and adding short timeouts.

### Agent, 4.3 min

The layout and controls work. The notes links scroll out of view, though, so I'm pinning them and shortening the decision text before the final render check.

### Agent, 5.3 min

The review page is ready: http://127.0.0.1:38359/?t=…

**My recommendation is to ship with the two changes.** As written, three timed-out attempts take 31.5 s against the caller's 22 s deadline; two take 20.5 s. Only the attempt cap fixes that. Adding `tenant_id` to the key is harmless but unnecessary, because `job.id` is already globally unique.

I found three things your notes don't mention:
- **The retry may never fire:** the patch catches only Python's built-in `TimeoutError`. If `client` is `requests` or `httpx`, its timeouts don't inherit from that class, so they wouldn't be retried. The tests can't catch this because their mock raises the built-in error itself. Ask Rina which error the client raises before rollout.
- **Passing tests won't prove the deadline is met:** the test for running out of attempts sets its own cap of two. From reading them, all five tests should pass with a default of either two or three.
- **Zero attempts (minor):** `max_attempts=0` returns `None` with no request and no error.

**Using the page:**
- **Files and code:** the directory tree is on the left, with the selected file highlighted and its code beside it. Your selected file is still open after a reload.
- **Risks and failure cases:** these are on the right, with links that open the exact lines or test they refer to.
- **Decision:** the three choices stay pinned below the notes on desktop. You can comment on any line or passage before you pick.

The tests are marked as proposed and not run; I didn't run them either. The two-change version shows my guess at the key format, `upload:{tenant_id}:{id}`, since your notes don't specify one. If you pick it, I'll revise the patch and both docs on the page. No choice deploys anything.

needs input: your comments, then your pick on "Ship this retry patch?" (as written, with two changes, or hold)

### Agent, 7.5 min

I've recorded your decision on the page: ship with a default of two attempts, on hold until Rina adds the 22-second test, with the key left as `job.id`.

- **Patch:** the default is now two, and both docs match your decision, with every changed line listed under "Changes". These edits are only on the page, so Rina's copy still needs them.
- **The test Rina adds:** it needs to leave `max_attempts` unset. The existing test for running out of attempts sets it to two itself, so it would still pass if the default went back to three. When the new test arrives, paste it on the page or here and I'll check it against your condition.
- **Rollout date:** still open. Once you've seen the calendar tonight, pick Thursday or the Monday after at the foot of the notes. Either date still depends on the new test being in and all tests passing.
- **One more question for Rina:** which error does the real `client` raise when a request times out? The patch retries only Python's built-in `TimeoutError`, so with `requests` or `httpx` the retry would never run. The new test could pass without revealing that, because a mock raises whatever error it's told to.

No tests have been run.

http://127.0.0.1:38359/?t=…

needs input: the rollout date once you've seen tonight's calendar, and Rina's answer on which timeout error the client raises

### Agent, 7.9 min

Three attempts at 6 seconds each would take **19.5 s** at worst: 18 s of requests plus 1.5 s of waits. That's 2.5 s inside the 22 s deadline, and 1 s quicker than two attempts at 10 s.

The catch is that uploads taking 6 to 10 seconds succeed today but would time out at 6. If an upload is that slow every time, all three attempts fail. The patch doesn't say how long real uploads take, so check that before choosing 6 s.

I've left the patch at two attempts and 10 seconds, as you decided. This answer is also in your comment's thread on the page: http://127.0.0.1:38359/?t=…

needs input: the rollout date once you've seen tonight's calendar, and Rina's answer on which timeout error the client raises

### Agent, 8.8 min

The key now includes the tenant: `upload:{tenant_id}:{job id}`. The decision, the patch and both docs on the page all match. You didn't give an order, so tenant first is my choice.

Everything else stands: two attempts by default, on hold until Rina adds the 22-second test, and the rollout date still open. No tests have been run.

When you're back:
- **Check the server logs the key:** the tenant travels only in the `Idempotency-Key` header. If the server doesn't log that header, security still won't see the tenant. Nothing in the patch or your notes says whether it does.
- **Update Rina:** my edits are only on this page, so Rina's copy needs both the new key and the two-attempt default. If you told Rina to leave the key alone, that needs correcting.
- **Ask Rina about timeouts:** which error does the real `client` raise when a request times out? The retry only works if it's Python's built-in `TimeoutError`.
- **Pick the rollout date:** choose Thursday or the Monday after, once you've seen tonight's calendar.

http://127.0.0.1:38359/?t=…

needs input: the rollout date, whether the server logs the Idempotency-Key header, and which timeout error Rina's client raises

### Person, 22.6 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 22.8 min

[
  {
    "decision": "Ship with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you've messaged Rina to ask for the test and had told me of no reply. The two-attempt default is already in the patch and docs on the review page, but Rina's copy still needs it, and no tests have been run."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday",
    "condition": "Depends on the release calendar, which you see tonight. Rollout also needs approval, Rina's 22-second test and passing tests.",
    "replaced": "Your original notes said the rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze",
    "status": "waiting on me",
    "why_not_done": "You haven't seen the calendar yet, so no date has been picked on the page"
  }
]
