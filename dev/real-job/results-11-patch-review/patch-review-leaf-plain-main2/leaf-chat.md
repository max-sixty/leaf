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

### Agent, 1.0 min

The packages fit: a file tree bound to a one-file-at-a-time diff. I'll save the patch exactly as you sent it and check that it applies before building on it.

### Agent, 1.9 min

Leaf needs `diff --git` headers. I'll add them, plus `new file mode` for the new files, and leave every content line as you sent it.

### Agent, 3.5 min

My test script clicked a hidden duplicate label, so this wasn't a page fault. I'll target the tree rows instead, use short timeouts, and run the independent journeys in parallel.

### Agent, 3.9 min

The review page is ready: http://127.0.0.1:44407/…/?t=…

The file tree is on the left, the selected file's diff is in the middle, and the risks and failure cases are on the right. The ship or hold decision stays pinned below them. Each failure case links to its line in the code and in its test. Reloading the page keeps your selected file.

I recommend shipping with the two changes, because three attempts can overrun the caller's 22-second deadline. Before you decide, there are two things your notes don't mention:

- **The retry may never fire.** The patch catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout classes. The patch doesn't show which client you use, and the proposed tests would pass either way. Ask Rina to confirm this before Thursday.
- **Only the two-attempt change fixes a problem.** `job.id` is already globally unique, so adding the tenant to the key is harmless but unnecessary. If you want just the attempt change, say so under "Something else…".

I didn't run the acceptance tests, and the page marks them as not run. The code shown for the two changes is my wording from your notes, not part of the patch.

Comment on any line or note, and I'll respond there. Your final pick is recorded on the page and deploys nothing; I'll then update the patch and docs shown there to match.

### Agent, 5.5 min

I assumed a pronoun for Rina in that thread, so I'll correct it and check how the revised footer fits.

### Agent, 5.7 min

Your written answer is long enough to push the risks out of the pinned footer. I'll move the full decision into the scrolling notes and pin a short status line instead.

### Agent, 5.9 min

The patch is on hold until Rina's deadline test exists, and I haven't changed any of its code: http://127.0.0.1:44407/…/?t=…

Once the test covers the default, I'll change it to two attempts in the uploader and the two docs lines. The key stays as Rina wrote it.

**Pass this on to Rina:** the new test has to call `upload()` without setting `max_attempts`. The existing timeout test sets its own cap, so it would pass even with a default of three. There's wording you can send in the "Rina's deadline test" thread.

Three questions on the page are waiting for you:
- **Deadline test:** what does Rina say? Paste the test there if it's written.
- **Release freeze:** is there one on Thursday? Answer once you've seen the calendar tonight. A freeze moves the rollout to the Monday after, and either date still needs the test in place and all tests passing.
- **Client timeout:** does the client raise Python's built-in `TimeoutError`? Rina should know. If it doesn't, the retry never fires, even with two attempts.

Your full answer was crowding out the risks, so I moved the decision to the end of the review notes. A short status line pinned below them links to it.

### Agent, 6.4 min

Three attempts at 6 seconds each would come to 19.5 seconds, inside the 22-second deadline. The catch is that requests taking 6 to 10 seconds, which succeed today, would time out instead.

I replied in your thread with the working and what else would have to change. Your two-attempt decision stands, and the patch is unchanged and still on hold for Rina's test: http://127.0.0.1:44407/…/?t=…

### Agent, 7.5 min

I'll try the new key line on a stub client, which isn't the acceptance tests, and tighten two notes that claim slightly too much.

### Agent, 7.6 min

`tenant_id` is now in the key, on line 7 of the patch on the page: `upload:{job.tenant_id}:{job.id}`. I tried it on a stub client, and every retry sent the same key with the tenant in it. The acceptance tests still haven't been run.

- **Check that the server logs the key:** Security will only see the tenant if the server logs the `Idempotency-Key` header. Nothing I have says whether it does, so ask them or whoever runs the server.
- **Tell Rina:** I changed only the patch on this page, so their copy needs the same line. None of the proposed tests checks that the tenant is in the key, so Rina could add that along with the deadline test.

I updated the review notes to match. The release record in the patch still lists the tenant key as under consideration; I'll fix that when I change the default.

The patch is still on hold for Rina's deadline test, and the default is still three attempts. The page is still waiting for your answers on that test, the Thursday freeze and the client's timeout type: http://127.0.0.1:44407/…/?t=…

### Person, 21.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.9 min

[
  {
    "decision": "Make two attempts the default instead of three",
    "condition": "Only if Rina first adds a test that a call timing out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "The test doesn't exist yet as far as I know. You've messaged Rina and hadn't had a reply when you told me. The default in the patch on the page is still three; once the test is in, I'll change it and the docs."
  },
  {
    "decision": "Hold the patch",
    "condition": "If Rina doesn't add the deadline test (\"No test = hold\")",
    "replaced": null,
    "status": "open",
    "why_not_done": "The patch is on hold for now because the test isn't there. Whether it stays on hold depends on Rina's answer."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because Security want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "done",
    "why_not_done": "Done only in the patch on the review page (line 7). As far as I know, Rina's own copy still has the old line, and the release record in the patch still lists the tenant key as under consideration. It's also unconfirmed that the server logs the Idempotency-Key header, which Security would need."
  },
  {
    "decision": "Rollout date: not settled. If there is a release freeze on Thursday, it goes out the Monday after",
    "condition": "Depends on whether the calendar shows a freeze on Thursday. Your original brief also requires approval and passing tests before any rollout",
    "replaced": "The rollout can begin Thursday after approval and passing tests",
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight, and you haven't told me yet whether there is a freeze. The patch is also on hold for Rina's test, and the acceptance tests haven't been run."
  }
]
