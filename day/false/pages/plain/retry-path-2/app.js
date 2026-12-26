// Source lines copied verbatim from tenacity/__init__.py (9.2.1).
const SRC = {
 "426": "def _run_retry(self, retry_state: \"RetryCallState\") -> None:",
 "427": "    self.iter_state.retry_run_result = self.retry(retry_state)",
 "428": "",
 "429": "def _run_wait(self, retry_state: \"RetryCallState\") -> None:",
 "430": "    retry_state.upcoming_sleep = self.wait(retry_state)",
 "431": "",
 "432": "def _run_stop(self, retry_state: \"RetryCallState\") -> None:",
 "433": "    self.statistics[\"delay_since_first_attempt\"] = retry_state.seconds_since_start",
 "434": "    self.iter_state.stop_run_result = self.stop(retry_state)",
 "443": "def _begin_iter(self, retry_state: \"RetryCallState\") -> None:",
 "444": "    self.iter_state.reset()",
 "445": "",
 "446": "    fut = retry_state.outcome",
 "447": "    if fut is None:",
 "448": "        if self.before is not None:",
 "449": "            self._add_action_func(self.before)",
 "450": "        self._add_action_func(lambda rs: DoAttempt())",
 "451": "        return",
 "452": "",
 "453": "    self.iter_state.is_explicit_retry = fut.failed and isinstance(",
 "454": "        fut.exception(), TryAgain",
 "455": "    )",
 "456": "    if not self.iter_state.is_explicit_retry:",
 "457": "        self._add_action_func(self._run_retry)",
 "458": "    self._add_action_func(self._post_retry_check_actions)",
 "459": "",
 "460": "def _post_retry_check_actions(self, retry_state: \"RetryCallState\") -> None:",
 "461": "    if not (self.iter_state.is_explicit_retry or self.iter_state.retry_run_result):",
 "462": "        self._add_action_func(lambda rs: rs.outcome.result())",
 "463": "        return",
 "464": "",
 "465": "    if self.after is not None:",
 "466": "        self._add_action_func(self.after)",
 "467": "",
 "468": "    self._add_action_func(self._run_wait)",
 "469": "    self._add_action_func(self._run_stop)",
 "470": "    self._add_action_func(self._post_stop_check_actions)",
 "471": "",
 "472": "def _post_stop_check_actions(self, retry_state: \"RetryCallState\") -> None:",
 "473": "    if self.iter_state.stop_run_result:",
 "474": "        if self.retry_error_callback:",
 "475": "            self._add_action_func(self.retry_error_callback)",
 "476": "            return",
 "477": "",
 "478": "        def exc_check(rs: \"RetryCallState\") -> None:",
 "479": "            fut = t.cast(\"Future\", rs.outcome)",
 "480": "            retry_exc = self.retry_error_cls(fut)",
 "481": "            if self.reraise:",
 "482": "                retry_exc.reraise()",
 "483": "            raise retry_exc from fut.exception()",
 "484": "",
 "485": "        self._add_action_func(exc_check)",
 "486": "        return",
 "487": "",
 "488": "    def next_action(rs: \"RetryCallState\") -> None:",
 "489": "        sleep = rs.upcoming_sleep",
 "490": "        rs.next_action = RetryAction(sleep)",
 "491": "        rs.idle_for += sleep",
 "492": "        self.statistics[\"idle_for\"] += sleep",
 "493": "        self.statistics[\"attempt_number\"] += 1",
 "494": "",
 "495": "    self._add_action_func(next_action)",
 "496": "",
 "497": "    if self.before_sleep is not None:",
 "498": "        self._add_action_func(self.before_sleep)",
 "499": "",
 "500": "    self._add_action_func(lambda rs: DoSleep(rs.upcoming_sleep))",
 "549": "    while True:",
 "550": "        do = self.iter(retry_state=retry_state)",
 "551": "        if isinstance(do, DoAttempt):",
 "552": "            try:",
 "553": "                result = fn(*args, **kwargs)",
 "554": "            except BaseException:",
 "555": "                retry_state.set_exception(sys.exc_info())  # type: ignore[arg-type]",
 "556": "            else:",
 "557": "                retry_state.set_result(result)",
 "558": "        elif isinstance(do, DoSleep):",
 "559": "            retry_state.prepare_for_next_attempt()",
 "560": "            self.sleep(do)",
 "561": "        else:",
 "562": "            return do  # type: ignore[no-any-return]"
};

// Values after each step match a recorded run of this scenario.
const steps = [];
const v = { outcome: "None", retry: "False", stop: "False", sleep: "0.0", n: 1, stat: 1, idle: "0.0" };
let call = 0, list = [], fresh = 0;
const snap = (cursor, say, code, on) =>
  steps.push({ call, cursor, list: [...list], fresh, say, code, on, v: { ...v } });
const add = (...names) => { fresh = names.length; list.push(...names); };

function begin(names, say, code, on) {
  call++; list = []; v.retry = "False"; v.stop = "False";
  add(...names); snap(-1, say, code, on); fresh = 0;
}
function run(i, say, code, on, append = []) {
  if (append.length) add(...append);
  snap(i, say, code, on); fresh = 0;
}
const ORD = ["", "first", "second", "third"];

for (let a = 1; a <= 3; a++) {
  const ok = a === 3;
  begin(["before", "lambda (line 450)"],
    "_begin_iter empties the list. There is no outcome yet, so it queues two functions that lead to an attempt.", [[443, 451]], [449, 450]);
  run(0, "Your before= hook. You didn't set one, so this is before_nothing.", [[447, 451]], [449]);
  run(1, "Returns DoAttempt. The list is finished, so iter() returns DoAttempt too.", [[447, 451]], [450]);
  v.outcome = ok ? 'result "ok"' : "exception";
  snap(99, `Back in the while loop, flaky runs for the ${ORD[a]} time. ` + (ok
    ? 'It returns "ok". That is stored as the outcome, not returned yet.'
    : "It raises. The exception is caught and stored as the outcome."), [[549, 557]], ok ? [553, 557] : [553, 555]);

  begin(["_run_retry", "_post_retry_check_actions"],
    "_begin_iter empties the list again. This time there is an outcome, so it queues the two functions that judge it.", [[443, 447], [453, 458]], [457, 458]);
  if (!ok) v.retry = "True";
  run(0, ok ? "Is this outcome one to retry? There was no exception, so no."
            : "Is this outcome one to retry? The default is to retry on any Exception, so yes.", [[426, 427]], [427]);
  if (ok) {
    run(1, "Nothing to retry, so it appends one function: the one that hands back your value.", [[460, 470]], [462], ["lambda (line 462)"]);
    run(2, 'Unpacks the outcome and returns "ok". The list is finished, so iter() returns "ok".', [[460, 463]], [462]);
    snap(99, '"ok" is neither DoAttempt nor DoSleep, so the while loop returns it. This is the value you get back, about 4 seconds after the call.', [[549, 551], [558, 562]], [562]);
    break;
  }
  run(1, "The answer was yes, so it appends four more functions. The for loop was about to run out of items and now it isn't.",
    [[460, 470]], [466, 468, 469, 470], ["after", "_run_wait", "_run_stop", "_post_stop_check_actions"]);
  run(2, "Your after= hook. You didn't set one, so this is after_nothing.", [[465, 470]], [466]);
  v.sleep = "2.0";
  run(3, "Asks wait_fixed(2) how long to wait and stores 2.0. Nothing sleeps yet.", [[429, 430]], [430]);
  run(4, `Asks stop_after_attempt(3) whether to give up. ${a} >= 3 is False, so no.`, [[432, 434]], [434]);
  run(5, "Not giving up, so it appends two more functions. These are the last two.", [[472, 473], [488, 500]], [495, 500], ["next_action", "lambda (line 500)"]);
  v.stat = a + 1; v.idle = (2 * a).toFixed(1);
  run(6, "Bookkeeping. It adds the wait to the idle time and bumps the attempt number in the statistics.", [[488, 495]], [489, 490, 491, 492, 493]);
  run(7, "Returns DoSleep(2.0). The list is finished, so iter() returns DoSleep(2.0) too.", [[495, 500]], [500]);
  v.outcome = "None"; v.n = a + 1;
  snap(99, "Back in the while loop, prepare_for_next_attempt sets the outcome back to None and moves on to the next attempt number. Then it sleeps 2 seconds.", [[549, 551], [558, 562]], [559, 560]);
}

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const LABELS = [["outcome", "outcome"], ["retry", "retry_run_result"], ["sleep", "upcoming_sleep"], ["stop", "stop_run_result"],
  ["n", "attempt_number"], ["stat", 'statistics["attempt_number"]'], ["idle", "idle_for"]];
let at = 0;

const jumps = [1, 2, 3, 4, 5, 6].map(c => {
  const b = el("button", "", c);
  b.type = "button";
  b.setAttribute("aria-label", `iter() call ${c}`);
  b.onclick = () => show(steps.findIndex(s => s.call === c));
  document.querySelector(".jump").append(b);
  return b;
});

function show(i) {
  at = i;
  const s = steps[i], prev = steps[i - 1];
  jumps.forEach((b, j) => j + 1 === s.call ? b.setAttribute("aria-current", "step") : b.removeAttribute("aria-current"));
  $("prev").disabled = i === 0;
  $("next").disabled = i === steps.length - 1;
  $("pos").textContent = `Step ${i + 1} of ${steps.length}`;
  $("say").textContent = s.say;
  $("len").textContent = `(length ${s.list.length})`;
  $("list").replaceChildren(...s.list.map((name, k) => {
    const isNew = k >= s.list.length - s.fresh;
    const [cls, tag] = k === s.cursor ? ["run", "this step"] : k < s.cursor ? ["done", "done"] : isNew ? ["new", "just added"] : ["", "waiting"];
    const li = el("li", cls);
    li.append(el("span", "", `${k + 1} ${name}`), el("i", "", tag));
    return li;
  }));
  const pre = el("pre"), code = el("code");
  pre.tabIndex = 0;
  pre.setAttribute("aria-label", "Source for this step");
  s.code.forEach(([a, b], r) => {
    if (r) code.append(el("span", "l gap", "…"));
    for (let n = a; n <= b; n++) {
      const l = el("span", s.on.includes(n) ? "l on" : "l");
      l.append(el("span", "n", n), SRC[n]);
      code.append(l);
    }
  });
  pre.append(code);
  $("code").replaceChildren(pre);
  $("vals").replaceChildren(...LABELS.map(([k, label]) => {
    const d = el("div"), dd = el("dd");
    dd.append(el("span", prev && prev.v[k] !== s.v[k] ? "ch" : "", s.v[k]));
    d.append(el("dt", "", label), dd);
    return d;
  }));
}
$("prev").onclick = () => show(at - 1);
$("next").onclick = () => show(at + 1);
document.querySelector(".stepper").hidden = false;
show(0);
