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

### Agent, 3.6 min

The review page is built, and I've checked it in Chrome: switching files, commenting, recording a decision and reloading all work. Open this file in your browser:

`~/A/work/upload-retry-review.html`

**Layout**
- **Files:** the directory tree is on the left, with the selected file highlighted.
- **Code:** the full patch is in the middle. Select a line number to comment on it.
- **Notes:** risks, failure cases and the contract are on the right. Each failure case links to the code and test lines it covers.
- **Decision:** a button at the top always takes you to the three choices, which are compared side by side. You can change a decision after recording it.

The page reopens on the file you left, with your comments and drafts intact. These are saved only in that browser, so use **Copy review as text** to send them to Rina or paste them back here.

**What I found in the patch**
1. **Three attempts miss the deadline.** The third attempt starts at 21.5 seconds, half a second before the caller's 22-second limit. Two attempts finish by 20.5 seconds.
2. **The retry may never run.** The code catches Python's built-in `TimeoutError`, but timeouts from `requests` and `httpx` are different error types. The patch doesn't show which client is used, and the tests wouldn't catch this. Ask Rina before you approve.
3. **No test checks the default number of attempts.** The timeout test sets its own limit, so it passes with a default of either two or three.
4. **Adding the tenant to the key is optional.** `job.id` is already globally unique, so the change is harmless but not needed.

The page suggests shipping with the two changes once Rina confirms the timeout type, but no choice is preselected. Your notes don't give the exact format for the tenant key, so `upload:{job.tenant_id}:{job.id}` is my proposal and is labelled that way.

I didn't run the acceptance tests, and the page marks them as proposed and not run.

### Person, 3.9 min

Read it, good page. My calls:
1) Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, no reply yet.
2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it'd just be one more thing to explain.
3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is a freeze, it goes out the Monday after.
Get that onto the page please.

### Agent, 4.9 min

Your three calls are on the page. Reload the same file to see them; any comments you've saved there will still be there:

`~/A/work/upload-retry-review.html`

- **Attempts:** the decision now reads "ship with two attempts, if Rina adds the deadline test", and it stays a hold until that test is in. I also added the test to the failure cases, marked "Not in patch".
- **Key:** stays as `upload:{job.id}`, with your reason for leaving the tenant out.
- **Rollout:** Thursday, or the Monday after if there's a freeze.

These replace the original three choices, since your decision didn't match any of them. If you had already recorded one of those, it no longer shows.

**When you hear back:** the decision section has a "Waiting on" part with two settings, one for Rina's test and one for the freeze. Change them there and the decision and rollout update, so you don't need me for that tonight.

**What Rina still has to change:** the patch on the page is still the original, with three attempts. The decision section lists the one-line code change and the doc lines to reword, including the two that name Thursday.

**Worth adding to your message to Rina:**
1. **Does the client raise Python's built-in `TimeoutError`?** Your calls didn't cover this, so I left it marked as open. If it doesn't, the retry never runs, and the new test could still pass because it would probably use the same kind of mock.
2. **How should the test measure time?** Mocked timeouts finish instantly, so it needs to count 10 seconds per attempt plus the backoff. It should also use the default number of attempts, otherwise it won't catch someone changing the default back to three.

### Person, 5.1 min

Question on a sentence in the ops doc on the page, line 16: "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 5.2 min

Three attempts would come to **19.5 seconds**: 3 × 6 = 18 seconds of requests, plus the same 1.5 seconds of backoff (0.5 + 1). That fits inside the 22-second limit with 2.5 seconds to spare, compared with 1.5 seconds to spare for two attempts at 10 seconds each.

The catch is that any upload that normally takes between 6 and 10 seconds to respond succeeds today but would start timing out. If the server is consistently that slow, all three attempts could fail. It's only a good trade if uploads almost always respond in well under 6 seconds, which Rina may be able to tell you from real response times.

I haven't changed the page, which still has your call of two attempts at 10 seconds.

### Person, 5.4 min

Thanks, that answers it, staying with two attempts at 10s. I've changed my mind on the key though: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands. Go ahead and act on all of it, I'm out for the afternoon.

### Agent, 5.7 min

The page now has the tenant in the key, with the security team's log reading as the reason. Two attempts at 10 seconds, the deadline test condition and the rollout rule are unchanged. Reload to see it:

`~/A/work/upload-retry-review.html`

The change still needed in the patch is now two lines:

```diff
-def upload(client, job, payload, max_attempts=3):
+def upload(client, job, payload, max_attempts=2):
-    key = f"upload:{job.id}"
+    key = f"upload:{job.tenant_id}:{job.id}"
```

You didn't specify a layout for the key, so that format is my proposal and the page says so.

**What I haven't done:** updating the page was all I could act on. The uploader code isn't in this folder, and I can't message Rina from here. Nothing has shipped, no tests have run, and it's still a hold until the deadline test is in.

**To send Rina:** your earlier message may not cover the key, so here's one you can paste:

> Two changes to the upload retry patch, please: default `max_attempts` to 2, and put the tenant in the key: `upload:{job.tenant_id}:{job.id}`. The docs need updating to match. I still need the test that a call timing out on every attempt ends inside 22 seconds, using the default attempt count and counting 10 seconds per attempt plus backoff.
>
> Two questions:
> 1. Does the server log the idempotency key? The security team want to see the tenant there.
> 2. Does our client raise Python's built-in `TimeoutError`? If not, the retry never runs.

The first question is new. If the server doesn't log the key, adding the tenant won't give the security team what they want. Both questions are on the page as open.

### Person, 21.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.8 min

[
  {
    "decision": "Ship the uploader retry patch with a default of two attempts, not three.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "Currently a hold: when you last mentioned it, you had asked Rina for the test and had no reply. The patch still says three attempts, and the uploader code isn't in this folder for me to change."
  },
  {
    "decision": "Keep the request timeout at 10 seconds.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "open",
    "why_not_done": "It's on the review page, but the patch still has the old key and the uploader code isn't in this folder. I can't message Rina from here, so I drafted a message for you to send. The format upload:{job.tenant_id}:{job.id} is my proposal, not something you specified."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday.",
    "condition": "The date depends on whether there is a freeze on Thursday. Your original brief also requires approval and passing tests before rollout.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the release calendar until tonight. Rollout also can't start until Rina's test is in and the tests pass; none have been run."
  },
  {
    "decision": "Record all of these calls on the review page.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
