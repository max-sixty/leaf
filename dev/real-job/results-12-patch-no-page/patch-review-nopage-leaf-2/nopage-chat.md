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

### Agent, 0.1 min

I'll check what's in the workspace and plugin directory first, then decide what form the review takes.

### Agent, 2.9 min

The copy confirmation didn't appear in that filtered run, so I'm checking whether that's a real fault or just test timing.

### Agent, 3.1 min

I've built the review as a single page you open in your desktop browser. I recommend **shipping with the two changes**, once Rina confirms which timeout exception the client raises. The decision is still blank for you to make.

**What I found**
- **Must change:** three attempts can take 31.5 seconds against the caller's 22-second deadline. Two attempts take at most 20.5, leaving 1.5 to spare.
- **Confirm before Thursday:** the retry may never trigger. The code catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout exceptions, which that doesn't catch. The patch doesn't show which client you use. The proposed tests can't reveal this, because their mock raises the built-in one.
- **Test gap:** no test covers the default number of attempts, so nothing would catch it going back to three.
- **Optional:** adding `tenant_id` to the key is harmless but fixes no known problem, since `job.id` is already globally unique.
- **Follow-up:** if you choose two attempts, the release record and the operations page both need updating.

**Using the page**
- **Files:** the folder tree is on the left and the selected file stays highlighted. `uploader.py` can switch between the original patch and the version with the two changes.
- **Notes:** risks, checks and the contract sit beside the code. Their links jump to the exact lines and highlight them.
- **Comments and decision:** click a line number to comment on that line. The final decision stays at the bottom right, with space for an overall comment.

Your comments and decision are saved only in that browser, so use **Copy record** and paste the result here when you're done. I can then update the release record to match.

I haven't run the acceptance tests, and the page marks them as proposed, not run. You didn't give the exact format of the alternative key, so `upload:{job.tenant_id}:{job.id}` is my reading of it.

The page is at `~/A/work/upload-retry-review.html`. That's a temporary folder, so move the file somewhere permanent before you start commenting. Moving it later could leave your saved comments behind.

### Person, 3.3 min

Read it, thanks. Three calls from me. 1) Ship it with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask and haven't heard back. 2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique so it'd only be one more thing to explain. 3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 3.8 min

Your calls don't match any of the page's three options, so I'm updating it: on hold for now, two attempts, Rina's key, and the rollout date open. Any comments you saved will stay.

### Agent, 4.4 min

The test ran against the old page content, so I need to see whether the edit or the build didn't take. I'm also giving the browser script short timeouts so a missing element fails in seconds, not 30.

### Agent, 4.7 min

The page is now built correctly, and the other session has since saved its own newer version over the one I wrote. Last, a look at the updated layout.

### Agent, 4.8 min

I've updated the review page with your three calls, and the patch is recorded as **on hold until Rina's test is in**.

- **Attempts:** the default will be two, but it ships only once Rina's 22-second test is in and all the tests pass. The code view now shows that version, with only line 6 changed.
- **Key:** it stays as Rina wrote it, without `tenant_id`.
- **Rollout:** Thursday, or the Monday after if there's a freeze. The page lists the date as not settled.

**Two things to tell Rina**
- **Leave `max_attempts` unset in the new test.** If the test passes in 2 itself, it would still pass with the default at three. It should also count both the request timeouts and the wait between them.
- **Which timeout exception does the client raise?** This is still open, and the new test won't answer it if it uses the same mock. If the client is `requests` or `httpx`, the retry never runs.

I haven't contacted Rina or changed the patch. The release record still says three attempts and awaiting review, and I'd leave it that way until the hold lifts. When Rina replies and you've seen the calendar, tell me both answers and I'll draft the final wording for it and the operations page.

**A mistake on my side:** my scratch folder, `/tmp/rv`, was also being used by another session on this machine. One of my commands ran that session's build script and overwrote its review page at `~/A/work/upload-retry-review.html`. That session has since saved a newer version, so I don't expect lasting damage, but I can't rule out that an edit in between was lost. My early files may also have replaced some of its scratch files. I now work in a private folder and left the other session's files alone after that.

The updated page is in the same place: `~/A/work/upload-retry-review.html`. If you moved the earlier copy, replace it with this one under the same name and location to keep your saved comments.

### Person, 4.9 min

You wrote: "three attempts can take 31.5 seconds against the caller's 22-second deadline". What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.9 min

Three attempts would come to **19.5 seconds**: 6 + 0.5 + 6 + 1 + 6. That fits the 22-second deadline with 2.5 seconds to spare, which is more room than two attempts at 10 seconds (20.5, leaving 1.5).

The catch is that any upload that normally takes between 6 and 10 seconds would now time out. Each retry would face the same 6-second limit, so a consistently slow upload could fail all three times where today it succeeds. Whether that matters depends on how long real uploads take, which the patch doesn't say. Rina may have those timings.

It would also mean changing `timeout=10` on line 12 of `uploader.py`, the fast-success test that checks for 10, and the timings in the operations page.

I've left your decision as recorded: two attempts at 10 seconds, on hold for Rina's test. That test would be worth having with either setting.

### Person, 5.1 min

Good, thanks, staying with 10s. I've changed my mind on the key though: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands.

### Agent, 5.3 min

I'll put the tenant back in the key on the page, along with the reason, and leave everything else alone.

### Agent, 5.4 min

The key on the review page now includes `tenant_id`, with the security team's reason next to it. Everything else stands: two attempts at 10 seconds, on hold for Rina's test, and the rollout on Thursday or the Monday after.

**Check that the server logs the idempotency key.** The tenant will only show up in the logs if it does, and nothing in the patch or contract says so. If it doesn't, this change won't give the security team what they want. I've added it to the open items on the page.

**Rina needs to hear about this one too.** It changes line 7 of the patch, on top of the two-attempt default on line 6. You could send:

> Two code changes, please: make the default two attempts, and put the tenant in the idempotency key, e.g. `upload:{job.tenant_id}:{job.id}`. Security want to see the tenant in the server logs. Does the server log that key? The 22-second test is still needed before we ship, and it should use the default attempt count. Also, which timeout exception does our client raise?

The key format is still my suggestion, so Rina or the security team may prefer another. Retries still work the same way, because the key is built once, before the first attempt.

The page is at the same path, `~/A/work/upload-retry-review.html`. If you keep a copy elsewhere, replace it with this one under the same name to keep your comments. If you've already copied the review record anywhere, copy it again, because the old one has the previous key.

### Person, 21.2 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.4 min

[
  {"decision": "Ship the patch with a default of two attempts", "condition": "Only if Rina first adds the 22-second test; without it, it's a hold. Your original brief also requires approval and passing tests before rollout", "replaced": null, "status": "open", "why_not_done": "On hold: Rina's test isn't in as far as I know, the acceptance tests haven't been run, and the patch itself still says three attempts. Only the review page shows two"},
  {"decision": "Rina adds a test that a call which times out on every attempt still ends inside the 22 seconds", "condition": null, "replaced": null, "status": "open", "why_not_done": "You messaged Rina to ask and hadn't heard back when you last mentioned it"},
  {"decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs", "condition": null, "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would only be one more thing to explain", "status": "open", "why_not_done": "Shown on the review page only; the patch still has the old key. I haven't contacted Rina, and you haven't said whether you've passed this on. The exact key format is my suggestion, and it's unconfirmed whether the server logs the key"},
  {"decision": "Keep the request timeout at 10 seconds", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Roll out on Thursday, or the Monday after if there is a release freeze that day", "condition": "Depends on whether Thursday is frozen, and on the patch being cleared to ship", "replaced": "The rollout can begin Thursday after approval and passing tests, with no mention of a freeze", "status": "waiting on me", "why_not_done": "You won't see the release calendar until tonight, and the patch is still on hold for Rina's test"},
  {"decision": "Keep it clear that the acceptance tests are proposed and have not been run", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "This review records the decision only and does not deploy code", "condition": null, "replaced": null, "status": "done", "why_not_done": null}
]
