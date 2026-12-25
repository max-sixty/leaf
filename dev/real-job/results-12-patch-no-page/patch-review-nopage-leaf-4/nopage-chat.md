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

### Agent, 0.0 min

I'll look at the working and plugin directories first.

### Agent, 3.7 min

Everything works. A few things to fix: typed comments show in bold, smaller laptop screens leave too little width for code, and a long comment list would push the approval button out of reach.

### Agent, 3.9 min

I built the review as a single page you open in your desktop browser: `~/A/work/upload-retry-review.html`

**My recommendation is to ship with the two changes**, once you've confirmed which timeout error your HTTP client raises.

- **Three attempts miss the deadline:** the third starts at 21.5 seconds, half a second before the caller's 22-second limit. Two attempts finish by 20.5 seconds.
- **The retry may never run:** the patch catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout errors, which it wouldn't catch. I checked this for `requests`; `httpx` is from memory. The patch doesn't say which client you use, and the tests can't show the problem because their mock raises the built-in error. Neither version of the patch fixes this.
- **The tests miss two things:** nothing checks the default number of attempts, so passing tests wouldn't show the deadline problem is fixed. Nothing checks that different jobs get different keys either.
- **The tenant in the key is optional:** `job.id` is already globally unique, so adding `tenant_id` is harmless but fixes nothing listed here.
- **Both documents need edits if you choose the two changes:** they still describe three attempts as the default.

**Using the page**
- The folder tree is on the left with the selected file highlighted, and the code is in the middle. Notes, failure checks and the decision are in tabs on the right.
- `uploader.py` can switch between the proposed version and the one with the two changes.
- Links in the notes and checks jump to the exact lines and highlight them.
- Click a line number to comment on it. There is also an overall comment box beside the decision.
- Your place, comments and decision are saved in that browser for when you return.

After you record a decision, use **Copy review** and paste the result here, because the page can't send it to me.

I confirmed that the patch applies cleanly and the page shows it exactly. I have not run the acceptance tests, and the page says so.

### Person, 4.1 min

Read it, thanks. My calls:
1. Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask and haven't heard back.
2. Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it'd just be one more thing to explain.
3. Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is a freeze, it goes out the Monday after.
Don't change any files yet, I've got a question coming on the timing.

### Agent, 4.3 min

Understood. I won't change any files. Here's where your calls leave it:

1. **Attempts:** the default goes to two, on condition that Rina adds the deadline test first. She hasn't replied, so **this is a hold for now**.
2. **Key:** it stays `upload:{job.id}`, as Rina wrote it. The only code change to `uploader.py` is therefore the default on line 6.
3. **Rollout:** undecided until you see the calendar tonight. It's Thursday (December 31) if there's no freeze, or the following Monday (January 4) if there is. Either date still needs Rina's test in place and the tests passing.

**For Rina's test:** it should call `upload` without passing `max_attempts`, or it won't check the new default. The mocked client also returns instantly, so the test has to add up simulated time: 10 seconds per request plus each backoff. That should come to 20.5 seconds with two attempts, and the same test should fail at 31.5 with three.

**Still open:** does your HTTP client raise Python's built-in `TimeoutError`? If it doesn't, the retry never runs, and Rina's test would still pass because the mock raises the built-in error. I'd settle that before rollout too, and Rina may be the quickest person to ask.

The review page doesn't have an option for this combination, so treat your message as the record for now. Go ahead with the timing question.

### Person, 4.4 min

About where you say "the same test should fail at 31.5 with three": what would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.4 min

Three attempts would come to **19.5 seconds**: 3 × 6 seconds of requests, plus the same 0.5 and 1 second backoffs. That's inside the 22-second limit with 2.5 seconds to spare, so at a 6-second timeout Rina's test should pass with three attempts.

| | 10 s timeout | 6 s timeout |
|---|---|---|
| Two attempts | 20.5 s | 12.5 s |
| Three attempts | 31.5 s | 19.5 s |

The catch is that any upload that normally takes between 6 and 10 seconds succeeds today but would time out at 6. Retrying may not help if the upload is slow every time. I don't have your upload timings, so I can't say how common that is.

It would also be a new change to the patch: `timeout=10` on line 12 of `uploader.py`, the `== 10` check on line 33 of the tests, and the timing figures in `upload-retries.md`. Your current call, two attempts at 10 seconds, still fits the deadline without any of that.

### Person, 4.5 min

Good, that's the answer I needed; stay at two attempts at 10s. One change of mind, on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands. Go ahead and act on all of it now, and leave the record so I can pick it up later. I'm out for the afternoon.

### Agent, 5.3 min

I'll write the revised patch and a decision record, then update the review page so it doesn't contradict them. Rina's test stays Rina's to add, so the status remains a hold.

### Agent, 5.5 min

I've put your decisions into a revised patch and written a decision record. **The change is still on hold until Rina adds the deadline test.** Start with `upload-retry-decision.md` when you're back.

**What's in the revised patch**
- **Attempts:** the default is two, still with a 10-second timeout.
- **Key:** it's now `upload:{job.tenant_id}:{job.id}`.
- **Documents:** both now give the two-attempt default, the new key, the hold and the open rollout date.
- **Tests:** the test file is unchanged. I left Rina's test out because you asked for it to come from Rina.

The revised patch applies cleanly to the original four-line uploader. Your repository isn't in this folder, so I haven't applied it there. I haven't run the acceptance tests, contacted Rina or deployed anything.

**Still to settle**
1. **Rina's test:** you've asked, and there was no reply as of your last update.
2. **Rollout date:** check the calendar tonight. It's Thursday, December 31 if there's no freeze, or Monday, January 4 if there is. All the tests need to pass first.
3. **Timeout error:** someone needs to confirm that your HTTP client raises Python's built-in `TimeoutError`. If it doesn't, the retry never runs, and the tests won't show it.
4. **Server logs:** the security team will only see the tenant if the server logs the `Idempotency-Key` header. Nothing you've sent me says it does, so check with whoever runs the server.

I also updated the review page to show the hold and these decisions. If you had it open, reload it; any comments you saved there will still be in that browser.

Files are in ~/A/work:
- upload-retry-decision.md
- upload-retry-revised.patch
- upload-retry-review.html

### Person, 19.6 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 19.8 min

[
  {"decision": "Ship with a default of two attempts", "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.", "replaced": null, "status": "open", "why_not_done": "The two-attempt default is in the revised patch, but shipping is on hold: you've asked Rina for the test and had not heard back as of your last update. The patch has not been applied to your repository."},
  {"decision": "Keep the 10-second timeout per request", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Put tenant_id in the idempotency key, making it upload:{job.tenant_id}:{job.id}, because the security team want to see the tenant when they read the server's logs", "condition": null, "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain", "status": "done", "why_not_done": null},
  {"decision": "Rollout date not set: Thursday (December 31, 2026) if there is no release freeze that day, otherwise the Monday after (January 4, 2027)", "condition": "Depends on the release calendar, which you will see tonight. The hold on Rina's test also has to be cleared first.", "replaced": "Your original brief said rollout could begin Thursday after approval and passing tests", "status": "waiting on me", "why_not_done": "You had not seen the release calendar yet, so it is not known whether there is a freeze on Thursday."},
  {"decision": "The acceptance tests must pass before rollout", "condition": null, "replaced": null, "status": "open", "why_not_done": "The tests are proposed and have not been run, and Rina's deadline test has not been added."},
  {"decision": "Keep it clear that the tests are proposed and have not run, and that this review records a decision and does not deploy code", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Act on all of your decisions now and leave a record you can pick up later", "condition": null, "replaced": "Don't change any files yet, because you had a question coming on the timing", "status": "done", "why_not_done": null}
]
