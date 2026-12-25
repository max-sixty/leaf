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

The page is drafted. I'm fixing three errors its check found: missing patch file headers on two diffs, and an unnamed question. Then I'll look at it in the browser.

### Agent, 3.8 min

The page passes its check; the failure was my test script's selector. I'll fix it and give it short timeouts.

### Agent, 4.0 min

Selection, line links, reload and the pick all work. Now I'll check how it looks.

### Agent, 4.1 min

The narrowed file list hides one file's line count, and one note overstates its point. I'll fix both, then serve the page.

### Agent, 4.3 min

The review page is ready: http://127.0.0.1:38229/…/?t=…

The folder tree is on the left, the selected file's code is in the middle, and the review notes are on the right. The ship/hold choice stays pinned along the bottom on desktop. You can comment on any line or note before you pick, and the page reopens on the file you last selected.

I recommend **shipping with the two changes**. As written, three timed-out attempts take 31.5 s, past the caller's 22 s deadline. The two-attempt default fixes that. Adding the tenant to the key is harmless but not needed, since `job.id` is already globally unique.

I found two risks that apply to either version:
- **The retry may never fire:** the patch catches only Python's built-in `TimeoutError`. Timeouts from `requests` and `httpx` are different exceptions, and the patch doesn't show which client you use. Check this with Rina before rollout.
- **The tests can't tell the two defaults apart:** all five passed with a default of three and with two when I ran them in a scratch copy with mock clients. That isn't the release run, so the page still marks them as proposed and not run in the repository.

Your pick only records the decision. If you choose the two changes, the patch itself, the operations guide and the release record all still need updating.

### Agent, 6.1 min

That was it. The sketch fails with three attempts and passes with two, and the earlier claim about the five tests still holds. Now I'll revise the page.

### Agent, 6.5 min

Good, but at 1280 px the stacked answers make the footer too tall. I'll put them side by side and publish.

### Agent, 6.8 min

The page now shows your decision: **on hold until Rina adds the deadline test**. After that, it ships with a default of two attempts and her key unchanged. http://127.0.0.1:38229/…/?t=…

**Waiting on you, when you know:**
- whether Rina has added the test
- whether there's a freeze on Thursday; if there is, rollout moves to the Monday after
- which HTTP client the uploader uses, which is another question for Rina

**Worth telling Rina:**
- **Her test has to use the default number of attempts.** The existing timeout test sets its own limit, so it would pass even if the default were still three. The page has a sketch you can send her. In a scratch copy with a mock client, it fails with three attempts and passes with two.
- **That test can't prove the real 22 seconds.** In `requests` and `httpx`, `timeout=10` limits each stage of a request, not the whole of it. If she uses either one, two attempts could still overrun, because there's only 1.5 s to spare.

The patch itself hasn't changed. The default in the code, the operations guide and the release record all still say three attempts.

### Agent, 7.5 min

Three attempts at 6 seconds each would take **19.5 s** at most, including the two waits. That fits the 22 s deadline with 2.5 s to spare, compared with 1.5 s for two attempts at 10 s.

The catch is that any upload request that normally takes 6 to 10 seconds would start timing out. Rina may know how common those are.

I answered in your comment thread and left your decision at two attempts with 10 s. If you'd rather have three at 6 s, tell me and I'll update the page: http://127.0.0.1:38229/…/?t=…

### Agent, 9.2 min

I'll check two claims I haven't tested yet: that the drafted changes apply cleanly on top of Rina's patch, and that the tenant is in the key actually sent.

### Agent, 9.3 min

The review page now has everything you've decided: http://127.0.0.1:38229/…/?t=…

- **Key:** it becomes `upload:<tenant_id>:<job_id>`.
- **Attempts:** the default is two.
- **Status:** still on hold until Rina adds the deadline test.
- **Rollout:** Thursday, or the Monday after if there's a freeze.

I also drafted the code change and matching edits to the operations guide and release record. In a scratch copy they apply cleanly on top of Rina's patch, and a retry sends the same tenant key both times. Her five tests and my sketch of the deadline test pass there with a mock client. **Nothing has changed in your repository**, which I don't have here, so Rina needs to apply the drafts.

**To pass on to Rina, since I can't message her:**
- The key has changed, and the drafts are ready to apply.
- If you already sent her my test sketch, replace it with the one on the page now. The earlier version crashes with the new key.
- Does the server log the idempotency key? Nothing in this review says so, and if it doesn't, the security team won't see the tenant.
- Which HTTP client does the uploader use? With `requests` or `httpx`, the retry would never fire as written.

When you're back, the page has three questions for you: whether the test is in, whether there's a freeze on Thursday, and which HTTP client it is.

### Person, 23.9 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 24.2 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts instead of three.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds.",
    "replaced": null,
    "status": "open",
    "why_not_done": "You had messaged Rina and had no reply when you last told me, and I haven't heard since that the test is in. The change to two attempts is drafted on the page but not applied, because I don't have the repository."
  },
  {
    "decision": "Hold the patch if there is no such test.",
    "condition": "Applies until Rina adds the test.",
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "open",
    "why_not_done": "It is drafted on the page as upload:<tenant_id>:<job_id> but not applied, because I don't have the repository. Rina has to apply it, and I can't message her. Whether the server logs the key is also unconfirmed."
  },
  {
    "decision": "Rollout date not decided yet: Thursday, or the Monday after if there is a release freeze that day.",
    "condition": "Depends on the release calendar, which you said you would see tonight. Either date also needs approval and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You haven't told me yet whether there is a freeze on Thursday."
  },
  {
    "decision": "Get everything updated with what you've decided.",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "The review page is updated, and the code, operations guide and release record changes are drafted there. The actual files are unchanged because I don't have the repository, so Rina has to apply the drafts."
  },
  {
    "decision": "This review only records the decision; it does not deploy code.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Keep it clear that the acceptance tests are proposed and have not been run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
