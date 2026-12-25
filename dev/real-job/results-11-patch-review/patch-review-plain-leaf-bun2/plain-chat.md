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

### Agent, 0.1 min

I'll check the workspace and load the design guidance first.

### Agent, 3.4 min

The core flow works. I still need to style the disabled button and look at the deadline chart and the two-change comparison.

### Agent, 3.6 min

The review page is ready. Open `~/A/work/upload-retry-review.html` in your browser; it's one file and works offline.

**How it works**
- **Layout:** the file tree is on the left, the full diff is in the middle, and the failure cases, risks and contracts are on the right. The selected file stays highlighted in the tree and named above the code.
- **Failure cases:** each case and risk links to the lines it concerns. Clicking a link opens that file and highlights them.
- **Comments:** click any line number to comment on that line. There is also an overall comment box beside the decision.
- **Decision:** "Go to decision" stays at the top of the page. The three options are compared side by side, and you can reopen the review after recording a decision.
- **Coming back:** your file, highlighted lines, comments and decision are saved in that browser only. Use "Copy review as text" to send them to Rina or paste them here.

**What I found in the patch**
- **I suggest shipping with the two changes.** As written, three timed-out attempts take 31.5 seconds against the 22-second deadline.
- **The tenant ID is optional.** `job.id` is already globally unique, so only the two-attempt default fixes a real problem.
- **The retry may never fire.** The code catches Python's built-in `TimeoutError`, but libraries such as `requests` and `httpx` raise their own timeout classes. The mocked tests wouldn't show this, so ask Rina which client is used.
- **No test covers the default attempt count.** The proposed tests would pass with either two or three.
- **Both documents describe three attempts.** They need edits if you choose two.

Your notes don't give the exact format for the tenant-and-job key, so the page shows `upload:{job.tenant_id}:{job.id}` as one possible version.

I checked the page in Chrome, including commenting, recording a decision and reloading. I did not run the acceptance tests, and the page marks them "Proposed, not run".

### Person, 4.0 min

Read it, nice page. None of your three options quite fits so here's where I've landed:
1) Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test = hold. I've messaged Rina to ask, haven't heard back.
2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it'd just be one more thing to explain.
3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is a freeze it goes out the Monday after.
Please get the page to reflect that.

### Agent, 5.1 min

The page now shows your decision in place of my three options. Reload the same file to see it: `~/A/work/upload-retry-review.html`. Comments you saved in that browser will still be there.

**What it says now**
- **Decision:** ship with a default of two attempts, but only if Rina first adds the 22-second test. No test means hold. This is at the top of the page and in the decision section.
- **Key:** stays as Rina wrote it, with your reason. The proposed code change is now just the default, from 3 to 2.
- **Deadline test:** marked "Asked, no reply yet", and listed with the failure cases as required but not in the patch.
- **Rollout:** no date set, because of the possible freeze.

**When you hear back:** the decision section has a choice for each open item, and the page's status updates when you pick one.
- **Test:** waiting for Rina, test added, or no test (hold).
- **Rollout:** not known yet, no freeze (Thursday), or freeze (the Monday after).

The diff is still Rina's original, and the page says so. Nobody has made the edit to two attempts yet. Both documents also still describe three attempts and a Thursday rollout, so I listed them as needing updates.

**Two things to tell Rina while you wait**
- **The new test should use the default attempt count.** The existing timeout test sets `max_attempts=2` itself. If the new one does too, it would pass even if the default stayed at three.
- **Which HTTP client does the uploader use?** If its timeouts aren't Python's built-in `TimeoutError`, the retry never runs, and a mocked deadline test would still pass. This is still listed as an open risk, but I didn't make it a condition of your decision.

### Person, 5.2 min

Question on the line in upload-retries.md, "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 5.3 min

Three attempts would take **19.5 seconds**: 3 × 6 s for the requests, plus the 0.5 s and 1 s waits between them. That fits inside the 22-second deadline with 2.5 seconds to spare.

For comparison, two attempts at 6 seconds would take 12.5 seconds.

The catch is that a shorter timeout gives up on slower uploads. Any request that normally takes between 6 and 10 seconds succeeds today but would time out and retry at 6. If the uploads are consistently that slow, all three attempts could fail. Before considering it, I'd ask Rina how long uploads usually take, especially the slowest ones.

I haven't changed the page. It still shows your decision of two attempts with the 10-second timeout.

### Person, 5.4 min

Thanks, that answers it. Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands. I'm stepping out for the afternoon, please finish up whatever's yours to do.

### Agent, 5.8 min

The page now has `tenant_id` back in the key, with the security team's reason. Reload the same file to see it: `~/A/work/upload-retry-review.html`. The two-attempt default, the test condition and the open rollout date are unchanged, and your saved comments are kept.

I also updated what depended on the key:
- **Code changes:** the page again shows two edits to Rina's patch, the default and the key. The key is written as `upload:{job.tenant_id}:{job.id}`, marked as one possible format.
- **Risks:** I added that no proposed test checks for the tenant in the key.
- **Copied review text:** it now gives the new key decision and the reason.

That's everything on my side. I haven't contacted Rina or changed any uploader code.

**Left for you**
1. **Tell Rina about the key.** Your earlier message was about the deadline test, so Rina may not know. You could send this:
   > One more change to the uploader patch: please include `tenant_id` in the idempotency key alongside `job.id`, e.g. `upload:{job.tenant_id}:{job.id}`. Security want to see the tenant in the server's logs. Could you add a test for it, and confirm the server logs the idempotency key? Also, which HTTP client does the uploader use, and does it raise Python's built-in `TimeoutError`? And please have the 22-second test use the default attempt count.
2. **Check the release calendar tonight**, then choose Thursday or the Monday after on the page.
3. **When Rina replies about the test**, mark it as added, or as no test, which means hold.

The question about the server's logs matters most. Nothing you've sent me says the server logs that key, and if it doesn't, this change won't show security the tenant.

### Person, 20.0 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 20.2 min

[
  {
    "decision": "Ship the upload retry patch with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "You had not heard back from Rina about the test when you last mentioned it, and the patch still defaults to three attempts"
  },
  {
    "decision": "Hold the patch",
    "condition": "If Rina does not add the 22-second test",
    "replaced": null,
    "status": "open",
    "why_not_done": "Not triggered so far: you have messaged Rina to ask for the test and had no reply when you last mentioned it"
  },
  {
    "decision": "Include tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "The page records it, but the patch still uses job.id only. I have not contacted Rina, and you have not said that you have told Rina about this change"
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that day",
    "condition": "Depends on the release calendar, and still needs your ship condition met and passing tests",
    "replaced": "Your original brief said rollout can begin Thursday after approval and passing tests, with no mention of a freeze",
    "status": "waiting on me",
    "why_not_done": "You said you would not see the release calendar until tonight"
  },
  {
    "decision": "Have the review page reflect your decisions, including the later key change",
    "condition": "The page only records the review and does not deploy code, and the proposed tests stay clearly marked as not run",
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
