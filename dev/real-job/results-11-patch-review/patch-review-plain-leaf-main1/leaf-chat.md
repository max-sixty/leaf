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

I've checked that the patch applies cleanly and confirmed the timing figures. Next I'm building the page: file tree, code, review notes and the decision, all in one window.

### Agent, 2.7 min

The code and notes read well, but on a 720px-tall window the decision hides most of the file tree. I'm moving it to a footer that stays in view.

### Agent, 3.5 min

Desktop works in both light and dark mode. The one weak spot is a tablet-width window, where the panes get squeezed, so I'm fixing that.

### Agent, 3.9 min

That fix collapsed the panes at tablet width, so I'm correcting it now.

### Agent, 4.2 min

The review page is ready: http://127.0.0.1:43143/…/?t=…

The file tree, code and failure cases sit side by side, with your three choices along the bottom. Your selected file is still open when you reload. Comment on any code line or note first, then make your pick; it records the decision and deploys nothing. I recommend shipping with the two changes, because the two-attempt cap fits the 22-second deadline.

I found three things that weren't in your notes:
- **Retries may never happen:** the patch only catches Python's built-in `TimeoutError`. `requests` and `httpx` raise their own timeout types, so check with Rina which client this is.
- **No test covers the default attempt cap:** the acceptance tests can't tell a default of three attempts from two.
- **The tenant ID adds no protection:** it's harmless, but `job.id` is already globally unique.

I haven't run the acceptance tests, and the page says so. I drafted the code shown for the two changes from your description, so check that it matches the alternative patch you have.

### Agent, 6.2 min

The hunk line counts in my drafted release-doc edit were wrong. I'll fix them, then recheck on the copy, with the live page still untouched.

### Agent, 7.0 min

Checking the page's timing claims against the actual code, using a simulated clock:

### Agent, 7.1 min

Your three decisions are on the page: http://127.0.0.1:43143/…/?t=…

It now reads "Not cleared to ship" until Rina adds the deadline test. The key is recorded as unchanged, and the rollout date is an open question. I also drafted the change to two attempts and the matching lines in both docs, but nothing has gone into a repository.

**Waiting on you:**
- **Tonight:** once you've seen the calendar, pick Thursday or the Monday after on the page.
- **When Rina replies:** tell me here or on the page, and I'll update the ship decision.
- **Still open from before:** which HTTP client the uploader uses. If it's plain `requests` or `httpx`, the retry would never run, and the new test wouldn't show that if it fakes the built-in `TimeoutError`.

**Worth passing to Rina:** the test needs to use the default number of attempts and count 10 seconds per request. A faked timeout returns instantly, so timing the test for real would pass even with three attempts. I ran the uploader code against a simulated clock: three attempts end at 31.5 seconds and two at 20.5. The acceptance tests themselves still haven't been run.

### Agent, 7.5 min

Three attempts at 6 seconds each would take at most 19.5 seconds, which fits the 22-second deadline. The catch is that uploads the server answers in 6 to 10 seconds work today but would start timing out.

I've replied in your comment thread with the details. The page still records your decision of two attempts at 10 seconds: http://127.0.0.1:43143/…/?t=…

### Agent, 8.8 min

The page states that the tenant will show up in the server's logs, but I can't check that. I'm adding that caveat to the page as well.

### Agent, 8.9 min

The key now includes the tenant ID, on the page and in the drafted edits, and your other decisions are unchanged: http://127.0.0.1:43143/…/?t=…

I also put everything agreed so far into one patch for Rina: `~/B/work/upload-retry-agreed.patch`. It applies cleanly to the original uploader code you pasted. In a simulated run where every request timed out, it stopped at 20.5 seconds and sent the same tenant key both times. I haven't sent it to Rina or applied it to your repository, and the acceptance tests still haven't been run.

**Still to settle:**
- **Ship or hold:** this stays on hold until Rina adds the deadline test, which isn't in the patch. Tell me when Rina replies.
- **Rollout date:** pick Thursday or the Monday after on the page once you've seen the calendar tonight. The docs in the patch still say Thursday.
- **Security logs:** ask the security team or whoever runs the server whether it logs the `Idempotency-Key` header. If it doesn't, adding the tenant ID won't show them anything.
- **HTTP client:** ask Rina which one the uploader uses. With plain `requests` or `httpx`, the retry would never run.

### Person, 12.9 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 13.1 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test means hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've messaged Rina, and I haven't heard from you that Rina has replied. The two-attempt default is in the draft patch file, but the test isn't, and the patch hasn't been sent to Rina or applied to your repository."
  },
  {
    "decision": "Keep the request timeout at 10 seconds with two attempts, not three attempts at 6 seconds",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Put tenant_id in the idempotency key, so the security team can see the tenant in the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It is on the page and in the draft patch file, but the patch hasn't been sent to Rina or applied to your repository. It is also unconfirmed whether the server logs the Idempotency-Key header, which the security team would need."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday",
    "condition": "Depends on whether the calendar shows a freeze. Either date also needs approval, including Rina's deadline test, and passing tests.",
    "replaced": "Rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze",
    "status": "waiting on me",
    "why_not_done": "You said you won't see the calendar until tonight. The docs in the draft patch still say Thursday."
  },
  {
    "decision": "The review page only records the review and does not deploy code, and it must make clear that the acceptance tests have not been run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
