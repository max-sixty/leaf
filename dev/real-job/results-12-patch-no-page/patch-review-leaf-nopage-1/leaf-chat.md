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

### Agent, 2.2 min

The review page is drafted. The diff viewer needs Git file headers, so I'm adding those, then checking the layout in a browser.

### Agent, 4.2 min

The page is served and all three choices now fit on the opening screen. I'm checking dark mode before I hand it over.

### Agent, 4.2 min

The upload retry review is ready: http://127.0.0.1:44335/…/?t=…

The file tree sits beside the code, with the review notes and your three choices on the right. You can comment on any line or sentence, then pick when you're ready.

I recommend shipping with the two changes, because three attempts can overrun the caller's 22-second deadline. Before rollout, Rina should confirm that the real client raises Python's built-in `TimeoutError`. Some libraries, including `requests`, raise their own timeout error, so the retry would never run, and the proposed tests wouldn't catch that.

I haven't run the acceptance tests, and the page says so. My notes come from reading the code, plus a check that the patch applies cleanly and a check of how `requests` reports timeouts. The exact tenant-and-job key format shown is my draft, since you didn't specify one.

### Agent, 6.4 min

Everything reads correctly, so I'm closing out the task.

### Agent, 6.4 min

Your decision is on the page: ship with two attempts, on hold until Rina's deadline test is in, with the key left as Rina wrote it. I've drafted the one-line code change, the release record and the operations guide to match. They're drafts on the page only, and nothing in the repository has changed: http://127.0.0.1:44335/…/?t=…

Two questions are waiting there for when you know: whether Rina's test is in, and whether Thursday falls in a release freeze. Until you answer, the release record says "on hold" and gives both possible dates.

Two things to pass on to Rina:
- **The deadline test:** it should use the default number of attempts and add up the request timeouts and waits. The existing cap test can't show this, because it sets its own cap and its fake client fails instantly.
- **The client's timeout error:** we still need to know which one the real client raises. If it isn't Python's built-in `TimeoutError`, the retry never runs, and a deadline test with a fake client would still pass.

### Agent, 7.3 min

I've answered your timeout question in its thread on the page: http://127.0.0.1:44335/…/?t=…

The agreed change is still two attempts of 10 seconds. If the answer changes your mind, tell me there and I'll redraft it.

Three questions are still waiting for you: Rina's deadline test, the Thursday freeze, and a new one about which timeout error the real client raises.

### Agent, 8.3 min

The tenant is back in the key: it's now `upload:{job.tenant_id}:{job.id}` in the draft code and the release record, and the page's decision says so too: http://127.0.0.1:44335/…/?t=…

I tried the drafted code with a simulated clock and every request timing out. It sent the same tenant key on both attempts and gave up at 20.5 seconds. That doesn't replace Rina's test, so the patch stays on hold until it's in, and the acceptance tests still haven't run.

- **Tell Rina:** the key is changing after all.
- **Check with whoever runs the server:** the security team will see the tenant only if the server logs the `Idempotency-Key` header, and nothing I have confirms that it does.

The same three questions are still waiting for you on the page: Rina's test, the Thursday freeze, and which timeout error the real client raises.

### Person, 22.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 22.9 min

[
  {"decision": "Ship the retry patch with a default of two attempts instead of three", "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.", "replaced": null, "status": "open", "why_not_done": "On hold: you've messaged Rina to ask for the test, and I haven't heard that she has replied or added it. The change to two attempts is only a draft on the review page, not in the repository."},
  {"decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs", "condition": null, "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain", "status": "open", "why_not_done": "Drafted on the review page as upload:{job.tenant_id}:{job.id}, but not in the repository. It ships with the patch, which is on hold."},
  {"decision": "Roll out on Thursday if there is no release freeze that day, otherwise on the Monday after", "condition": "The patch must be off hold and the tests passing first. The date depends on the release calendar, which you said you would see tonight.", "replaced": "Rollout can begin Thursday after approval and passing tests, with no mention of a freeze", "status": "waiting on me", "why_not_done": "You haven't told me yet whether Thursday is in a release freeze. Rina's test is also outstanding, and the acceptance tests have not run."},
  {"decision": "This review records the decision and does not deploy code", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Keep it clear that the acceptance tests are proposed and have not run", "condition": null, "replaced": null, "status": "done", "why_not_done": null}
]
