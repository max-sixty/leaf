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

### Agent, 2.1 min

The page is drafted. I'm fixing the diff headers it needs, then checking it in a browser.

### Agent, 4.1 min

The upload retry review is ready: http://127.0.0.1:39561/…/?t=…

The folder tree, the selected file, and the review notes sit side by side, with your three choices pinned under the notes. Your selected file stays selected when you reload the page. You can comment on any line or note before you choose.

I recommend shipping with both changes. The two-attempt default is the one that matters, because a third attempt runs past the caller's 22-second limit. Adding the tenant to the key is harmless but fixes nothing today, since `job.id` is already unique.

I also found two problems your notes don't mention:
- **The retry may never run:** the patch catches only Python's built-in `TimeoutError`. If the real client is `requests`, its timeouts are a different error and won't be retried. The mocked tests can't reveal this, so Rina should confirm the client before rollout.
- **The default is untested:** the tests that exercise the retry limit set it themselves, so they can't tell a default of two from three.

I haven't run the proposed tests, and the page says they are unrun. Your choice only records the review. After it, I'll draft the matching release record on the page.

### Agent, 6.3 min

The review page now shows your decision: the patch is on hold until Rina adds the 22-second test. Once that's in, it ships with two attempts and Rina's key unchanged. http://127.0.0.1:39561/…/?t=…

**Two questions are waiting for you there:**
- Is Rina's test in?
- Is there a release freeze on Thursday? You can answer this once you've seen the calendar tonight.

**Two things to add to your message to Rina:**
- **Leave `max_attempts` unset in the test.** Otherwise it won't check the default. There's a draft on the page you can send. I ran only that test, on a scratch copy: it fails with three attempts and passes with two.
- **Confirm the real client raises Python's built-in `TimeoutError`.** If it doesn't, the retry never runs, and neither the existing tests nor the new one would show it. The page lists this as an open risk, not as one of your conditions.

I also drafted matching edits to the release record and the operations doc. They exist only on the page, and Rina's patch is unchanged. The five original tests still haven't been run.

### Agent, 7.0 min

I've answered your timeout question in its thread on the page: http://127.0.0.1:39561/…/?t=…. Three attempts would fit inside the 22-second limit, but slower uploads that succeed today could start failing.

Your decision is unchanged. Three questions are waiting on the page: whether Rina's test is in, whether there's a freeze on Thursday, and a new one about whether the real client raises Python's `TimeoutError`. You can put that last one to Rina along with the test.

### Person, 7.1 min

Thanks, staying with 10s. Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands.

### Agent, 7.6 min

The tenant is now in the key, and requests still give up after 10 seconds. The decision, the code change and the release record draft on the page all match: http://127.0.0.1:39561/…/?t=…

- **Format:** the key is now `upload:{job.tenant_id}:{job.id}`. You didn't specify a format, so that one is my choice. Retries still work the same way.
- **Check the logs:** the security team will see the tenant only if the server logs the `Idempotency-Key` header. Nothing in the patch or your notes says it does, so ask whoever runs the server.
- **Tell Rina:** the patch now needs two code edits, the two-attempt default and the new key. Rina's own version is unchanged.

The patch is still on hold until Rina adds the 22-second test. The same three questions are waiting on the page: Rina's test, the Thursday freeze, and whether the real client raises Python's `TimeoutError`.

### Person, 12.2 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 12.4 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts instead of three",
    "condition": "Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test, it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you messaged Rina to ask for the test and, when you last mentioned it, hadn't heard back. The change to two attempts is only drafted on the review page; Rina's patch still says three."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "waiting on me",
    "why_not_done": "Drafted only on the review page, as upload:{job.tenant_id}:{job.id}, a format I chose. Rina's patch still has the old key, and you haven't said whether Rina has been told. It is also unconfirmed that the server logs the Idempotency-Key header, which the security team would need to see the tenant."
  },
  {
    "decision": "Keep the request timeout at 10 seconds, after asking what three attempts would come to at 6 seconds",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that day",
    "condition": "The date depends on whether there is a release freeze on Thursday. Rollout also needs approval and passing tests.",
    "replaced": "Rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze",
    "status": "waiting on me",
    "why_not_done": "You can't see the release calendar until tonight. The patch is also still on hold, and the five proposed tests haven't been run."
  }
]
