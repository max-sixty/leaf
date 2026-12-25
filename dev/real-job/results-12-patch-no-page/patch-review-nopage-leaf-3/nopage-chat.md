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

I'll check what's in the workspace and plugin directory before choosing how to present this.

### Agent, 1.1 min

The workspace is empty, so I'll build a self-contained review page. First I'm saving the patch exactly as supplied, checking that it applies, and testing one doubt about `TimeoutError`.

### Agent, 2.6 min

Every link lands on the right lines. After a reload, though, the recorded decision was gone, so I'm looking into that.

### Agent, 3.1 min

I built the review as a single page you open in your browser: `~/A/work/upload-retry-review.html`

**My recommendation is to ship with the two changes, once you confirm which exception your client raises on a timeout.** If it isn't Python's built-in `TimeoutError`, hold.

- **Deadline:** as written, three attempts can take 31.5 s against the caller's 22 s limit. Two attempts take 20.5 s, leaving 1.5 s for everything else the caller does.
- **The retry may never fire:** the patch catches only the built-in `TimeoutError`. If `client` is a `requests` session, its timeout is a different exception and skips the retry; I confirmed this on requests 2.31. The patch doesn't show which client you use, and the tests can't reveal the problem because their mock raises `TimeoutError` directly.
- **Test gap:** the attempt-cap test passes `max_attempts=2` itself, so nothing checks the default or the 22 s limit.
- **Tenant in the key:** this is harmless but not needed, because `job.id` is already globally unique. Only the attempt cap fixes a real problem.
- **Docs:** both describe three attempts as the proposed default, so they need updating if you choose two.

**Using the page**
- **Files:** the directory tree is on the left with the selected file highlighted, and the code is in the middle. For the uploader, you can switch between the patch as written and the version with the two changes. I chose the exact spelling of the tenant key, `upload:{job.tenant_id}:{job.id}`.
- **Notes:** risks, failure cases and contracts are on the right, with links that jump to the relevant lines.
- **Comments:** click any line number to comment on that line, or write an overall comment beside the decision.
- **Decision:** "Go to decision" stays at the top. Nothing is preselected, and the page asks for a comment before it records your choice.

Your selected file, comments and decision are saved only in that browser, and I can't see them. When you've decided, use "Copy record" and paste it here.

The acceptance tests are still **not run**, and the page says so. I only checked that the patch applies cleanly and that its Python compiles. I also saved your patch as `proposed.patch` in the same folder.

### Person, 3.4 min

Read it, and the page. Where I am:
1. Attempts: ship with a default of two, but only if Rina first adds a test showing that a call which times out on every attempt still ends inside the 22 seconds. No test = hold. I've messaged Rina to ask and haven't heard back.
2. Key: leave tenant_id out, keep the key as Rina wrote it. Job ids are already unique, so it'd just be one more thing to explain.
3. Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 4.1 min

Your answers don't match any of the page's three options, so I'm updating it to show where you've landed. Nothing gets recorded as final.

### Agent, 4.2 min

**This is on hold until Rina's test is in.** I agree on two attempts and on leaving `tenant_id` out.

**Tell Rina what the test has to do.** The mocks in the current tests time out instantly, so a test built the same way would finish inside 22 seconds even with three attempts. To prove your condition, it needs to:
- call `upload` without passing `max_attempts`, so it checks the real default
- use a fake clock that adds 10 s per request plus each backoff
- check that the total stays under 22 s: it should fail at three attempts (31.5 s) and pass at two (20.5 s)

**One question your conditions don't cover:** which exception does the real client raise when it times out? If it's a `requests` session, the retry never runs. Rina's test could still pass, because its fake client would raise the `TimeoutError` the patch expects. I'd ask Rina this in the same message, and hold if the answer isn't `TimeoutError`.

**Rina also has three edits to make**, because the patch still says three attempts:
- **`uploader.py`, line 6:** change the default to two.
- **`upload-retries.md`, lines 16–17:** describe two attempts as the default.
- **`artifact-uploader.md`, lines 8 and 10:** change the default to two, and drop the line saying the tenant key is still being considered.

**Rollout** stays open until you've seen the calendar: Thursday, or the Monday after if there's a freeze. If you mean this coming Thursday, that's December 31, and the Monday after is January 4.

I've updated the page with all of this; reload it to see the changes. The final call is now "Ship with two attempts" or "Hold", with a separate choice for the rollout date. Comments you've already saved there are kept. I haven't recorded a decision, contacted Rina or changed `proposed.patch`.

When Rina replies, paste the test here and I'll check that it really proves the 22-second limit.

### Person, 4.3 min

About this sentence of yours: "as written, three attempts can take 31.5 s against the caller's 22 s limit". What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.4 min

Three attempts would come to **19.5 s**: 3 × 6 s for the requests, plus backoffs of 0.5 s and 1 s. That fits inside the 22 s limit with 2.5 s to spare, slightly more room than two attempts at 10 s (20.5 s, 1.5 s to spare).

The catch is that any upload that normally takes between 6 and 10 seconds succeeds today but would time out at 6. If uploads are regularly that slow, all three attempts could fail where a single 10 s attempt would have worked. So it's only a good trade if nearly all your uploads finish well under 6 s, and I haven't seen any timing data.

It would also be a different change from the one you've settled on: `timeout=10` on line 12 becomes 6, the default stays at three, and the fast-success test, which checks for a timeout of 10, needs updating. Rina's deadline test would still be needed, counting 6 s per request.

Without that timing data, I'd stay with two attempts at 10 s.

### Person, 4.5 min

Thanks, leave the timeout at 10. Changed my mind on the key though: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. The rest stands. Get everything up to date with that, I'm stepping out for the afternoon.

### Agent, 4.9 min

The review page now has `tenant_id` in the key, along with the security team's reason for it. Reload the page to see it. The timeout stays at 10 seconds, and your other conditions haven't changed, so **this is still on hold until Rina's deadline test is in**.

**Check that the server logs the idempotency key.** The key only shows security the tenant if it appears in those logs, and nothing in the patch or your notes says it does. I've added this to the page as something to confirm before rollout.

I left `proposed.patch` as Rina's original, so the code and doc edits still need to come from Rina. I haven't contacted Rina; here's a message you can send:

> Hi Rina, here's where the upload retry patch stands. We'll ship it once these are in:
>
> 1. In `uploader.py`, change the default to `max_attempts=2` and the key to `f"upload:{job.tenant_id}:{job.id}"`. Keep the timeout at 10. The tenant is there so security can see it in the server's logs.
> 2. Add a test that a call which times out on every attempt still ends inside 22 seconds. Please use the default `max_attempts` and a fake clock that counts 10 s per request plus the backoff. It should fail with three attempts and pass with two.
> 3. Add a check that the key contains the tenant. No current test covers that.
> 4. Update the docs: `upload-retries.md` lines 16–17 and `artifact-uploader.md` lines 7–10 should give two attempts as the default, and the release record should say the key includes the tenant.
>
> Two questions: does our real client raise Python's built-in `TimeoutError` when it times out? `requests` doesn't, and then the retry would never run. And does the server log the idempotency key?
>
> The rollout date is still open. I'll confirm it once I've checked for a release freeze.

**Left for you:**
- **Tonight:** check the calendar for a freeze. It's Thursday if there isn't one, or the Monday after if there is.
- **When Rina replies:** record your final call on the page. I haven't recorded one for you. If you'd already recorded one with the old key, the page will ask you to record it again.

### Person, 21.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.9 min

[
  {
    "decision": "Ship with a default of two attempts",
    "condition": "Only if Rina first adds a test showing that a call which times out on every attempt still ends inside the 22 seconds. No test = hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold. You messaged Rina to ask for the test and had not heard back when you last mentioned it. Rina's patch still defaults to three attempts."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "The review page shows the new key, but Rina's patch still has the old one. I haven't contacted Rina; I drafted a message for you to send."
  },
  {
    "decision": "Leave the request timeout at 10 seconds",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that day",
    "condition": "Depends on the release calendar, which you will see tonight. Your original brief also requires approval and passing tests first.",
    "replaced": "Rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze",
    "status": "waiting on me",
    "why_not_done": "You had not seen the calendar yet. Approval has not been given and the tests have not been run."
  },
  {
    "decision": "Make the final call on the patch yourself, after commenting. It records the review and does not deploy code.",
    "condition": "Shipping depends on Rina's deadline test; without it the call is hold",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You have commented, but I have no final call from you and have not recorded one. Shipping also has to wait for Rina's test."
  },
  {
    "decision": "Keep it clear that the acceptance tests are proposed and have not been run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Get everything up to date with tenant_id in the key and the rest unchanged",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "The review page is up to date. I left proposed.patch as Rina's original, so the code, test and doc edits still need to come from Rina."
  }
]
