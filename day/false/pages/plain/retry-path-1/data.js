// Source excerpts copied from files/retry-path
var CODE = {
 "wrap": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    390,
    "def wrapped_f(*args: t.Any, **kw: t.Any) -> t.Any:",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    395,
    "    copy = self.copy()",
    true
   ],
   [
    "",
    "…",
    false
   ],
   [
    402,
    "    copy._local.statistics = stats  # noqa: SLF001",
    false
   ],
   [
    403,
    "    self._local.statistics = stats",
    false
   ],
   [
    404,
    "    return copy(f, *args, **kw)",
    true
   ]
  ]
 },
 "begin_new": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    443,
    "def _begin_iter(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    444,
    "    self.iter_state.reset()",
    false
   ],
   [
    445,
    "",
    false
   ],
   [
    446,
    "    fut = retry_state.outcome",
    false
   ],
   [
    447,
    "    if fut is None:",
    true
   ],
   [
    448,
    "        if self.before is not None:",
    true
   ],
   [
    449,
    "            self._add_action_func(self.before)",
    true
   ],
   [
    450,
    "        self._add_action_func(lambda rs: DoAttempt())",
    true
   ],
   [
    451,
    "        return",
    true
   ]
  ]
 },
 "begin_done": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    443,
    "def _begin_iter(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    444,
    "    self.iter_state.reset()",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    446,
    "    fut = retry_state.outcome",
    false
   ],
   [
    447,
    "    if fut is None:",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    453,
    "    self.iter_state.is_explicit_retry = fut.failed and isinstance(",
    false
   ],
   [
    454,
    "        fut.exception(), TryAgain",
    false
   ],
   [
    455,
    "    )",
    false
   ],
   [
    456,
    "    if not self.iter_state.is_explicit_retry:",
    true
   ],
   [
    457,
    "        self._add_action_func(self._run_retry)",
    true
   ],
   [
    458,
    "    self._add_action_func(self._post_retry_check_actions)",
    true
   ]
  ]
 },
 "before": {
  "where": "tenacity/before.py",
  "lines": [
   [
    25,
    "def before_nothing(retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    26,
    "    \"\"\"Before call strategy that does nothing.\"\"\"",
    false
   ]
  ]
 },
 "doattempt": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    450,
    "self._add_action_func(lambda rs: DoAttempt())",
    true
   ]
  ]
 },
 "call": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    549,
    "while True:",
    false
   ],
   [
    550,
    "    do = self.iter(retry_state=retry_state)",
    false
   ],
   [
    551,
    "    if isinstance(do, DoAttempt):",
    true
   ],
   [
    552,
    "        try:",
    true
   ],
   [
    553,
    "            result = fn(*args, **kwargs)",
    true
   ],
   [
    554,
    "        except BaseException:",
    true
   ],
   [
    555,
    "            retry_state.set_exception(sys.exc_info())  # type: ignore[arg-type]",
    true
   ],
   [
    556,
    "        else:",
    true
   ],
   [
    557,
    "            retry_state.set_result(result)",
    true
   ]
  ]
 },
 "run_retry": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    426,
    "def _run_retry(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    427,
    "    self.iter_state.retry_run_result = self.retry(retry_state)",
    true
   ]
  ]
 },
 "post_retry": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    460,
    "def _post_retry_check_actions(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    461,
    "    if not (self.iter_state.is_explicit_retry or self.iter_state.retry_run_result):",
    false
   ],
   [
    462,
    "        self._add_action_func(lambda rs: rs.outcome.result())",
    false
   ],
   [
    463,
    "        return",
    false
   ],
   [
    464,
    "",
    false
   ],
   [
    465,
    "    if self.after is not None:",
    true
   ],
   [
    466,
    "        self._add_action_func(self.after)",
    true
   ],
   [
    467,
    "",
    true
   ],
   [
    468,
    "    self._add_action_func(self._run_wait)",
    true
   ],
   [
    469,
    "    self._add_action_func(self._run_stop)",
    true
   ],
   [
    470,
    "    self._add_action_func(self._post_stop_check_actions)",
    true
   ]
  ]
 },
 "post_ok": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    460,
    "def _post_retry_check_actions(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    461,
    "    if not (self.iter_state.is_explicit_retry or self.iter_state.retry_run_result):",
    true
   ],
   [
    462,
    "        self._add_action_func(lambda rs: rs.outcome.result())",
    true
   ],
   [
    463,
    "        return",
    true
   ],
   [
    464,
    "",
    false
   ],
   [
    465,
    "    if self.after is not None:",
    false
   ],
   [
    466,
    "        self._add_action_func(self.after)",
    false
   ],
   [
    467,
    "",
    false
   ],
   [
    468,
    "    self._add_action_func(self._run_wait)",
    false
   ],
   [
    469,
    "    self._add_action_func(self._run_stop)",
    false
   ],
   [
    470,
    "    self._add_action_func(self._post_stop_check_actions)",
    false
   ]
  ]
 },
 "after": {
  "where": "tenacity/after.py",
  "lines": [
   [
    25,
    "def after_nothing(retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    26,
    "    \"\"\"After call strategy that does nothing.\"\"\"",
    false
   ]
  ]
 },
 "run_wait": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    429,
    "def _run_wait(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    430,
    "    retry_state.upcoming_sleep = self.wait(retry_state)",
    true
   ]
  ]
 },
 "run_stop": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    432,
    "def _run_stop(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    433,
    "    self.statistics[\"delay_since_first_attempt\"] = retry_state.seconds_since_start",
    false
   ],
   [
    434,
    "    self.iter_state.stop_run_result = self.stop(retry_state)",
    true
   ]
  ]
 },
 "post_stop": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    472,
    "def _post_stop_check_actions(self, retry_state: \"RetryCallState\") -> None:",
    false
   ],
   [
    473,
    "    if self.iter_state.stop_run_result:",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    488,
    "    def next_action(rs: \"RetryCallState\") -> None:",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    495,
    "    self._add_action_func(next_action)",
    true
   ],
   [
    496,
    "",
    false
   ],
   [
    497,
    "    if self.before_sleep is not None:",
    true
   ],
   [
    498,
    "        self._add_action_func(self.before_sleep)",
    false
   ],
   [
    499,
    "",
    false
   ],
   [
    500,
    "    self._add_action_func(lambda rs: DoSleep(rs.upcoming_sleep))",
    true
   ]
  ]
 },
 "next_action": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    488,
    "def next_action(rs: \"RetryCallState\") -> None:",
    false
   ],
   [
    489,
    "    sleep = rs.upcoming_sleep",
    false
   ],
   [
    490,
    "    rs.next_action = RetryAction(sleep)",
    false
   ],
   [
    491,
    "    rs.idle_for += sleep",
    false
   ],
   [
    492,
    "    self.statistics[\"idle_for\"] += sleep",
    false
   ],
   [
    493,
    "    self.statistics[\"attempt_number\"] += 1",
    false
   ]
  ]
 },
 "dosleep": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    500,
    "self._add_action_func(lambda rs: DoSleep(rs.upcoming_sleep))",
    true
   ]
  ]
 },
 "sleep": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    558,
    "        elif isinstance(do, DoSleep):",
    true
   ],
   [
    559,
    "            retry_state.prepare_for_next_attempt()",
    true
   ],
   [
    560,
    "            self.sleep(do)",
    true
   ],
   [
    "",
    "…",
    false
   ],
   [
    641,
    "def prepare_for_next_attempt(self) -> None:",
    false
   ],
   [
    642,
    "    self.outcome = None",
    false
   ],
   [
    643,
    "    self.outcome_timestamp = None",
    false
   ],
   [
    644,
    "    self.attempt_number += 1",
    false
   ],
   [
    645,
    "    self.next_action = None",
    false
   ]
  ]
 },
 "result": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    462,
    "self._add_action_func(lambda rs: rs.outcome.result())",
    true
   ]
  ]
 },
 "ret": {
  "where": "tenacity/__init__.py",
  "lines": [
   [
    549,
    "while True:",
    false
   ],
   [
    550,
    "    do = self.iter(retry_state=retry_state)",
    false
   ],
   [
    551,
    "    if isinstance(do, DoAttempt):",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    558,
    "    elif isinstance(do, DoSleep):",
    false
   ],
   [
    "",
    "…",
    false
   ],
   [
    561,
    "    else:",
    true
   ],
   [
    562,
    "        return do  # type: ignore[no-any-return]",
    true
   ]
  ]
 }
};
