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

I'll check the workspace and the design guidance first.

### Agent, 2.9 min

The patch text on the page matches yours exactly. Next I'll test the page in a browser.

### Agent, 3.4 min

The review page is ready. Open this file in your browser: `~/A/work/upload-retry-review.html`

**Layout**
- **Files:** a folder tree sits on the left. The selected file stays highlighted, and its full path stays above the code.
- **Code:** the diff is in the middle. The two-change version appears under `uploader.py`.
- **Review notes:** risks, failure cases, contract and decision are on the right. Each risk and failure case links to its lines in the code and tests.
- **Comments and decision:** the "Comment and decide" button is always at the top. Click a line number to comment on that line, then record one of your three choices, which you can change later.

When you come back, the page restores your selected file, scroll position, comments, unfinished comment and decision. All of that is saved only in that browser, so use "Copy review as text" to send it to Rina or paste it here.

**My recommendation**, also on the page, is to ship with the two changes once one question is settled:
- **Ask Rina first:** the code catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout errors that don't inherit from it. If the real client is one of those, the retry never runs under either version. The mocked tests wouldn't show this.
- **Two attempts fix a known problem:** three attempts can take 31.5 seconds against the 22-second deadline. Two take 20.5 seconds.
- **The tenant in the key is optional:** `job.id` is already globally unique. Your notes don't give the exact key format, so the one shown, `upload:{job.tenant_id}:{job.id}`, is my suggestion.
- **Test gap:** no test checks the default number of attempts or what the key contains, so the suite wouldn't confirm either change.

I checked that the diff on the page matches your patch exactly, and tried file switching, comments, saving and the decision flow in Chrome. I did not run the proposed acceptance tests, and the page says they have not been run.

### Person, 3.8 min

Read it, thanks. Decisions, none of the three options quite fits:
1) Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test = hold. I've messaged Rina to ask, no reply yet.
2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, it'd just be one more thing to explain.
3) Thursday rollout: can't say yet. Might be a release freeze that day, I won't see the calendar until tonight. If there is one it goes out the Monday after.
Please get that onto the page.

### Agent, 4.9 min

Your decisions are on the page and replace the three original options. Reload the same file: `~/A/work/upload-retry-review.html`. Comments you've already added there will still be in place.

**What the page now says**
- **Status:** not cleared to ship, waiting for Rina's test. This shows in the header and at the top of the review notes.
- **Two attempts:** ships only if Rina first adds the 22-second test. Without the test, it's a hold.
- **Key:** stays as Rina wrote it, with your reason. The code view now shows a single changed line, the default going from 3 to 2.
- **Rollout:** no date set. It's Thursday if there's no freeze, or the Monday after if there is.

There are two menus under the decision, one for where Rina's test stands and one for what the calendar says. Change them as you hear back and the status updates. They're saved only in your browser, and "Copy review as text" includes the decision and current status.

**Worth passing on to Rina**
- **How to write the test:** it should call `upload` without setting `max_attempts`, and count both request time and backoff. The existing cap test sets two attempts itself, so it would pass even if the default stayed at three. The page marks this as my suggestion, not your condition.
- **Still open:** does the real client raise Python's built-in `TimeoutError`? If not, the retry never runs, and the new test could pass without showing it. You didn't mention this one, so I left it as an open risk and didn't make it a condition.
- **Docs to update:** both docs still describe three attempts, and the release record also mentions the tenant key. If rollout moves to Monday, both also name Thursday. The page links to the exact lines.

I haven't changed Rina's patch or contacted them, and the acceptance tests still haven't been run.

### Person, 5.3 min

Question on the sentence in upload-retries.md, line 16: "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 5.3 min

**19.5 seconds**: three requests at 6 seconds is 18, plus the same two backoffs (0.5 + 1.0 = 1.5). That fits the 22-second deadline with 2.5 seconds to spare, compared with 1.5 seconds for two attempts at 10.

The catch is that any upload that normally takes between 6 and 10 seconds succeeds today but would time out at 6. It could then fail on all three attempts, even though the server may have created the object. Before choosing this, I'd ask Rina how long slow uploads really take.

It would also mean changing `timeout=10` on line 12 of `uploader.py`, the fast-success test that checks for 10 (line 33 of `test_uploader.py`), and the timing lines in `upload-retries.md`.

I haven't changed the page. It still shows your decision of two attempts at 10 seconds.

### Person, 5.4 min

Got it, thanks, staying with two at 10s. Changed my mind on the key though: put tenant_id in it after all. Security team want to see the tenant when they read the server's logs. The other decisions stand. I'm out this afternoon, please get it all acted on.

### Agent, 5.8 min

I'll switch the key on the page and write the agreed edits up as a revised patch Rina can apply.

### Agent, 6.0 min

The page now says the tenant goes in the key, and I've written your decisions up as a revised patch for Rina. **It still isn't cleared to ship**, because the deadline test has to come from Rina. I have no way to message Rina from here, so the patch still needs sending.

**Done**
- **Review page:** the key decision now includes `tenant_id`, with the security team's reason. Your other decisions, comments and menu settings are unchanged.
- **Revised patch:** the default is two attempts, the key is `upload:{job.tenant_id}:{job.id}`, and both docs match. That key format is my suggestion. The patch applies cleanly to the original code, but none of the tests have been run.

**Check with Rina: does the server log the key?** The tenant is only sent inside the `Idempotency-Key` request header. If the server doesn't write that header to its logs, security won't see the tenant. I added this to the page as an open risk.

**Message you can send Rina, with the patch attached:**

> We're going with two attempts at 10 seconds, and tenant_id in the idempotency key so security can see the tenant in the server's logs. The attached patch has both, plus the doc edits. Before it can ship, I need you to add a test that a call which times out on every attempt still ends inside 22 seconds. Please use the default max_attempts and count the backoff too. Without that test it's on hold.
>
> Two questions: does the server log the Idempotency-Key header? And does our client raise Python's built-in TimeoutError? If it doesn't, the retry never runs.
>
> Rollout is Thursday at the earliest, or the Monday after if there's a release freeze. I'll confirm once I've seen the calendar.

**Left for you:** check the calendar tonight and set the rollout menu on the page. Both docs still say Thursday, so they'll need a small edit if it moves to Monday.

Files are in ~/A/work:
- upload-retry-review.html
- upload-retry-decided.patch

### Person, 22.4 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 22.6 min

[
  {
    "decision": "Ship with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test = hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "Rina's test isn't in yet: you messaged Rina to ask and had no reply when you last mentioned it. The two-attempt default is on the review page and in the revised patch, but the patch has not shipped and no tests have been run."
  },
  {
    "decision": "Keep the request timeout at 10 seconds, with two attempts",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It is on the review page and in the revised patch, but the patch has not shipped. The exact format, upload:{job.tenant_id}:{job.id}, is my suggestion. It is also unconfirmed that the server logs the Idempotency-Key header, which security would need in order to see the tenant."
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that Thursday",
    "condition": "Depends on whether the release calendar shows a freeze on Thursday. The two-attempt decision's test condition also has to be met first.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you won't see the calendar until tonight. Both docs still say Thursday and need an edit if it moves to Monday."
  },
  {
    "decision": "Get the decisions onto the review page",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Get everything acted on while you are out this afternoon",
    "condition": null,
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "The page is updated and the revised patch is written, but I can't message Rina from here. You need to send Rina the patch and the drafted message, unless you already have."
  }
]
