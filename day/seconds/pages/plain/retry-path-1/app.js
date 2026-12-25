// tenacity/__init__.py, lines 426-500, copied from files/retry-path
const FIRST=426,SRC=[
"    def _run_retry(self, retry_state: \"RetryCallState\") -> None:",
"        self.iter_state.retry_run_result = self.retry(retry_state)",
"",
"    def _run_wait(self, retry_state: \"RetryCallState\") -> None:",
"        retry_state.upcoming_sleep = self.wait(retry_state)",
"",
"    def _run_stop(self, retry_state: \"RetryCallState\") -> None:",
"        self.statistics[\"delay_since_first_attempt\"] = retry_state.seconds_since_start",
"        self.iter_state.stop_run_result = self.stop(retry_state)",
"",
"    def iter(self, retry_state: \"RetryCallState\") -> DoAttempt | DoSleep | t.Any:",
"        self._begin_iter(retry_state)",
"        result = None",
"        for action in self.iter_state.actions:",
"            result = action(retry_state)",
"        return result",
"",
"    def _begin_iter(self, retry_state: \"RetryCallState\") -> None:",
"        self.iter_state.reset()",
"",
"        fut = retry_state.outcome",
"        if fut is None:",
"            if self.before is not None:",
"                self._add_action_func(self.before)",
"            self._add_action_func(lambda rs: DoAttempt())",
"            return",
"",
"        self.iter_state.is_explicit_retry = fut.failed and isinstance(",
"            fut.exception(), TryAgain",
"        )",
"        if not self.iter_state.is_explicit_retry:",
"            self._add_action_func(self._run_retry)",
"        self._add_action_func(self._post_retry_check_actions)",
"",
"    def _post_retry_check_actions(self, retry_state: \"RetryCallState\") -> None:",
"        if not (self.iter_state.is_explicit_retry or self.iter_state.retry_run_result):",
"            self._add_action_func(lambda rs: rs.outcome.result())",
"            return",
"",
"        if self.after is not None:",
"            self._add_action_func(self.after)",
"",
"        self._add_action_func(self._run_wait)",
"        self._add_action_func(self._run_stop)",
"        self._add_action_func(self._post_stop_check_actions)",
"",
"    def _post_stop_check_actions(self, retry_state: \"RetryCallState\") -> None:",
"        if self.iter_state.stop_run_result:",
"            if self.retry_error_callback:",
"                self._add_action_func(self.retry_error_callback)",
"                return",
"",
"            def exc_check(rs: \"RetryCallState\") -> None:",
"                fut = t.cast(\"Future\", rs.outcome)",
"                retry_exc = self.retry_error_cls(fut)",
"                if self.reraise:",
"                    retry_exc.reraise()",
"                raise retry_exc from fut.exception()",
"",
"            self._add_action_func(exc_check)",
"            return",
"",
"        def next_action(rs: \"RetryCallState\") -> None:",
"            sleep = rs.upcoming_sleep",
"            rs.next_action = RetryAction(sleep)",
"            rs.idle_for += sleep",
"            self.statistics[\"idle_for\"] += sleep",
"            self.statistics[\"attempt_number\"] += 1",
"",
"        self._add_action_func(next_action)",
"",
"        if self.before_sleep is not None:",
"            self._add_action_func(self.before_sleep)",
"",
"        self._add_action_func(lambda rs: DoSleep(rs.upcoming_sleep))"
];
// [name, origin, function shown, first line, last line, highlighted lines, note]
// origin: s = there at the start, r = _post_retry_check_actions, p = _post_stop_check_actions
const seedTry=[443,451,[447,449,450],"<code>outcome</code> is <code>None</code>, so there is a try to make. <code>_begin_iter</code> puts two functions in the list."];
const seedJudge=[443,458,[456,457,458],"<code>outcome</code> is set, so there is something to judge. <code>_begin_iter</code> puts two functions in the list, and the loop is about to start."];
const judge=(ok,stop)=>[
 ["_run_retry","s",426,427,[427],ok?"The default rule is to retry on any <code>Exception</code>. The try returned, so <code>retry_run_result</code> is <code>False</code>.":"The default rule is to retry on any <code>Exception</code>. The try raised one, so <code>retry_run_result</code> becomes <code>True</code>."],
 ...(ok?[["_post_retry_check_actions","s",460,470,[461,462,463],"No retry is wanted, so it appends one function and returns early. Wait and stop are never added. The list goes from 2 to 3."],
 ["lambda: outcome.result()","r",462,462,[462],"Unwraps the stored result and returns <code>\"ok\"</code>. The list is finished, so <code>iter()</code> returns <code>\"ok\"</code>, and <code>__call__</code> returns that to you."]]
 :[["_post_retry_check_actions","s",460,470,[466,468,469,470],"A retry is wanted, so it appends four functions to the list being looped over. <strong>The list goes from 2 to 6</strong>, and the loop carries on into them."],
 ["after_nothing","r",465,466,[466],"The default <code>after=</code> hook. It does nothing."],
 ["_run_wait","r",429,430,[430],"Asks <code>wait_fixed(2)</code> how long to wait and stores 2.0 in <code>upcoming_sleep</code>. Nothing sleeps here."],
 ["_run_stop","r",432,434,[434],stop?"Asks <code>stop_after_attempt(3)</code>. This was try 3, and 3 ≥ 3, so <code>stop_run_result</code> becomes <code>True</code>.":"Asks <code>stop_after_attempt(3)</code>. This was try 1, and 1 is less than 3, so <code>stop_run_result</code> is <code>False</code>."],
 ...(stop?[["_post_stop_check_actions","r",472,486,[473,485,486],"Time to give up, so it appends one function that raises. The list goes from 6 to 7."],
 ["exc_check","p",478,483,[480,483],"Raises <code>RetryError</code> from the <code>ConnectionError</code>. The exception goes straight out through <code>iter()</code> and <code>__call__</code> to you."]]
 :[["_post_stop_check_actions","r",472,500,[495,500],"Not stopping, so it appends two more: <strong>the list goes from 6 to 8</strong>. There is no <code>before_sleep=</code> hook, so that one is skipped."],
 ["next_action","p",488,493,[491,492,493],"Bookkeeping: adds 2.0 to <code>idle_for</code> and moves <code>statistics[\"attempt_number\"]</code> to 2."],
 ["lambda: DoSleep(2.0)","p",500,500,[500],"Returns <code>DoSleep(2.0)</code>. Nothing more was added, so the loop ends and <code>iter()</code> returns it. <code>__call__</code> does the actual sleep."]])])];
const CASES=[
 {label:"After a failure: 2 → 8",seed:seedJudge,acts:judge(false,false)},
 {label:"Before a try: stays at 2",seed:seedTry,acts:[["before_nothing","s",448,449,[449],"The default <code>before=</code> hook. It does nothing, and adds nothing to the list."],["lambda: DoAttempt()","s",450,450,[450],"Returns a <code>DoAttempt</code>. The list is finished, so <code>iter()</code> returns it, and <code>__call__</code> runs your function."]]},
 {label:"After the success: 2 → 3",seed:seedJudge,acts:judge(true)},
 {label:"If try 3 had failed: 2 → 7",seed:seedJudge,acts:judge(false,true)}];
let c=0,k=0;const $=id=>document.getElementById(id);
const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
const lenAt=(a,k)=>{let n=2;for(let i=0;i<k;i++){if(a[i][0]==="_post_retry_check_actions")n+=a.filter(x=>x[1]==="r").length;if(a[i][0]==="_post_stop_check_actions")n+=a.filter(x=>x[1]==="p").length}return n};
CASES.forEach((x,i)=>{const b=document.createElement("button");b.textContent=x.label;b.onclick=()=>{c=i;k=0;draw()};$("pick").append(b)});
function draw(){
 const {acts,seed}=CASES[c],n=lenAt(acts,k),was=k?lenAt(acts,k-1):n;
 [...$("pick").children].forEach((b,i)=>b.setAttribute("aria-pressed",i===c));
 $("lh").textContent=`The list: ${n} functions`;
 $("list").style.minHeight=acts.length*43+"px";
 $("list").innerHTML=acts.slice(0,n).map((a,i)=>`<li class="${a[1]}${i===k-1?" now":""}"><b>${i+1}</b><code>${esc(a[0])}</code><em>${i>=was?"just added":i===k-1?"just ran":i<k?"done":""}</em></li>`).join("");
 const [from,to,hl,note]=k?acts[k-1].slice(2):seed;
 $("ch").innerHTML=k?`Just ran: <code>${esc(acts[k-1][0])}</code>`:"Before the loop: <code>_begin_iter</code>";
 $("note").innerHTML=note;
 const ls=SRC.slice(from-FIRST,to-FIRST+1),ind=Math.min(...ls.filter(s=>s.trim()).map(s=>s.search(/\S/)));
 $("code").innerHTML=ls.map((s,i)=>`<span class="l${hl.includes(from+i)?" hl":""}"><i>${from+i}</i>${esc(s.slice(ind))}</span>`).join("");
 $("count").textContent=k?`${k} of ${acts.length} functions run`:`Not started`;
 $("prev").disabled=k===0;$("next").disabled=k===acts.length;
}
$("prev").onclick=()=>{k--;draw()};$("next").onclick=()=>{k++;draw()};
draw();
