"use strict";
// Minutes are counted from 00:00 UTC of the morning the night leads into; 23:30 is -30.
const T0=-120, T1=420, MAXSTART=360, SUMMER=240, WINTER=300, LIMIT=2;
const JOBS=[
 {id:"backup_full",min:95,big:1,now:60,sug:-30},
 {id:"sync_suppliers",min:40,now:90,sug:90},
 {id:"stock_recount",min:70,big:1,now:120,sug:80},
 {id:"invoices_pdf",min:25,now:135,sug:135},
 {id:"reindex_search",min:55,big:1,now:150,sug:175},
 {id:"sales_rollup",min:45,big:1,now:180,sug:165},
 {id:"vacuum_tables",min:150,big:1,now:180,sug:0,only:"sun"},
 {id:"report_email",min:5,now:210,sug:220},
 {id:"archive_year",min:120,big:1,now:240,sug:0,only:"arc"},
];
const J=Object.fromEntries(JOBS.map(j=>[j.id,j]));
const NIGHTS={wk:"Monday to Saturday",sun:"Sunday",arc:"Archive night"};
const $=id=>document.getElementById(id);
const preset=k=>Object.fromEntries(JOBS.map(j=>[j.id,j[k]]));
const KEY="night-jobs-v1";
let S={start:preset("sug"),arc:false}, slow=0, hist=[];
try{const s=JSON.parse(localStorage.getItem(KEY));
 if(s&&JOBS.every(j=>Number.isInteger(s.start[j.id])&&s.start[j.id]>=T0&&s.start[j.id]<=MAXSTART))S={start:s.start,arc:!!s.arc};}catch{}

const pct=m=>(m-T0)/(T1-T0)*100;
const fmt=m=>{m=((Math.round(m)%1440)+1440)%1440;return String(m/60|0).padStart(2,"0")+":"+String(m%60).padStart(2,"0")};
const mins=m=>{m=Math.round(m);return m<60?m+" min":(m/60|0)+" h"+(m%60?" "+m%60+" min":"")};
const nights=()=>S.arc?["wk","sun","arc"]:["wk","sun"];
const inNight=(j,n)=>!j.only||j.only===n;

function analyse(n,p){
 const f=1+p/100, runs=JOBS.filter(j=>inNight(j,n)).map(j=>({j,a:S.start[j.id],b:S.start[j.id]+j.min*f}));
 const big=runs.filter(r=>r.j.big), pts=[...new Set(big.flatMap(r=>[r.a,r.b]))].sort((x,y)=>x-y);
 const segs=[];
 for(let i=0;i<pts.length-1;i++){
  const on=big.filter(r=>r.a<=pts[i]&&r.b>=pts[i+1]);
  if(on.length)segs.push({a:pts[i],b:pts[i+1],n:on.length,ids:on.map(r=>r.j.id)});
 }
 const crowds=[];
 for(const s of segs)if(s.n>LIMIT){
  const l=crowds.at(-1);
  if(l&&l.b===s.a){l.b=s.b;l.n=Math.max(l.n,s.n);s.ids.forEach(i=>l.ids.add(i))}
  else crowds.push({a:s.a,b:s.b,n:s.n,ids:new Set(s.ids)});
 }
 const last=runs.reduce((x,y)=>y.b>x.b?y:x), due=n==="arc"?WINTER:SUMMER;
 const salesEnd=S.start.sales_rollup+J.sales_rollup.min*f, gap=S.start.report_email-salesEnd;
 return{runs,segs,crowds,peak:Math.max(...segs.map(s=>s.n)),last,due,gap,salesEnd,
  ok:!crowds.length&&last.b<=due+1e-6&&gap>=-1e-6};
}
const fits=p=>nights().every(n=>analyse(n,p).ok);

/* build once */
for(let m=T0;m<=T1;m+=60){
 const s=document.createElement("span");s.style.left=pct(m)+"%";s.textContent=fmt(m).slice(0,2)+":00";
 $("axis").append(s);
 const i=document.createElement("i");i.style.left=pct(m)+"%";$("overlay").append(i);
}
$("overlay").insertAdjacentHTML("beforeend",
 `<i class="due" style="left:${pct(SUMMER)}%"><b>6:00 Gdańsk<br>summer</b></i><i class="due w" style="left:${pct(WINTER)}%"><b>6:00 Gdańsk<br>winter</b></i><i class="cross" id="cross" hidden></i>`);
const ui={};
for(const j of JOBS){
 const r=document.createElement("div");r.className="row";
 r.innerHTML=`<div class="name">${j.id}<small>${j.min} min${j.only==="sun"?", Sunday only":j.only==="arc"?", once a year":""}</small></div>
 <div class="when"><input type="text" inputmode="numeric" aria-label="Start of ${j.id}, UTC" maxlength="5"></div>
 <div class="track"><div class="clip"><div class="ghostbar"></div></div>
 <div class="bar ${j.big?"":"small"}" role="slider" tabindex="0" aria-label="Start of ${j.id}" aria-valuemin="${T0}" aria-valuemax="${MAXSTART}"></div><span class="endlab"></span></div>`;
 const u=ui[j.id]={r,inp:r.querySelector("input"),bar:r.querySelector(".bar"),ghost:r.querySelector(".ghostbar"),lab:r.querySelector(".endlab"),track:r.querySelector(".track")};
 if(j.id==="archive_year"){
  u.off=document.createElement("div");u.off.className="never";
  u.off.innerHTML=`<span>30 February does not exist, so this never runs.</span><button>Try first Monday of February</button>`;
  u.off.querySelector("button").onclick=()=>{save();S.arc=true;render();u.inp.focus()};
  u.track.append(u.off);
  u.back=document.createElement("button");u.back.className="linkish";u.back.textContent="back to 30 Feb";
  u.back.onclick=()=>{save();S.arc=false;render();u.off.querySelector("button").focus()};
  r.querySelector(".name").append(u.back);
 }
 $("rows").append(r);
 u.inp.onchange=()=>{
  const m=/^(\d{1,2})[:.]?(\d{2})$/.exec(u.inp.value.trim());
  let t=m&&+m[1]<24&&+m[2]<60?+m[1]*60+ +m[2]:null;
  if(t!==null&&t>=1440+T0)t-=1440;
  if(t===null||t>MAXSTART){
   $("err").textContent=`${j.id}: “${u.inp.value}” was not used. Type a time from 22:00 to 06:00, like 23:30.`;
   u.inp.value=fmt(S.start[j.id]);return}
  save();S.start[j.id]=t;render();
 };
 const move=t=>{S.start[j.id]=Math.max(T0,Math.min(MAXSTART,Math.round(t/5)*5));render()};
 let d=null;
 u.bar.onpointerdown=e=>{if(e.button)return;u.bar.setPointerCapture(e.pointerId);d={x:e.clientX,s:S.start[j.id],saved:false}};
 u.bar.onpointermove=e=>{if(!d)return;
  const dx=e.clientX-d.x;if(!d.saved){if(Math.abs(dx)<3)return;save();d.saved=true}
  move(d.s+dx/u.track.clientWidth*(T1-T0))};
 u.bar.onpointerup=u.bar.onpointercancel=()=>{d=null};
 u.bar.onkeydown=e=>{
  const k={ArrowLeft:-5,ArrowDown:-5,ArrowRight:5,ArrowUp:5,PageDown:-30,PageUp:30}[e.key];
  if(k){e.preventDefault();save();move(S.start[j.id]+k)}};
}
{const r=document.createElement("div");r.className="row";
 let t="";for(let m=T0;m<T1;m+=15)t+=`<i class="tick" style="left:${pct(m)}%;width:${3/(T1-T0)*100}%"></i>`;
 r.innerHTML=`<div class="name">price_feed<small>3 min, not moved</small></div><div class="every when">every 15 min</div><div class="track">${t}</div>`;
 $("rows").append(r);}
const stripUi={};
for(const n in NIGHTS){
 const s=document.createElement("div");s.className="strip";
 s.innerHTML=`<div class="name">${NIGHTS[n]}</div><div class="plot"></div>`;
 $("strips").append(s);stripUi[n]={s,plot:s.lastElementChild};
}

function save(){hist.push(JSON.stringify(S));if(hist.length>200)hist.shift()}

function cronLines(){
 const old={backup_full:"0 1 * * *",sync_suppliers:"30 1 * * *",stock_recount:"0 2 * * *",invoices_pdf:"15 2 * * *",reindex_search:"30 2 * * *",sales_rollup:"0 3 * * *",vacuum_tables:"0 3 * * 0",report_email:"30 3 * * *",archive_year:"0 4 30 2 *"};
 const out=JOBS.map(j=>{
  const m=(S.start[j.id]+1440)%1440, hm=`${m%60} ${m/60|0}`;
  let t=hm+" * * *",cmd=j.id;
  if(j.only==="sun")t=hm+" * * "+(S.start[j.id]<0?6:0);
  if(j.only==="arc"){t=S.arc?hm+" 1-7 2 *":old.archive_year;if(S.arc)cmd='[ "$(date +\\%u)" = 1 ] && archive_year'}
  return{t:t.padEnd(15)+cmd,was:t===old[j.id]?null:old[j.id]};
 });
 out.push({t:"*/15 * * * *".padEnd(15)+"price_feed",was:null});return out;
}

function render(){
 const f=1+slow/100, A=Object.fromEntries(nights().map(n=>[n,analyse(n,slow)]));
 for(const j of JOBS){
  const u=ui[j.id],a=S.start[j.id],b=a+j.min*f,on=j.only!=="arc"||S.arc;
  u.r.classList.toggle("off",!on);
  for(const e of[u.inp,u.bar,u.lab])e.hidden=!on,e.style.display=on?"":"none";
  u.ghost.style.display=on&&a!==j.now?"":"none";
  if(u.off){u.off.style.display=on?"none":"";u.back.style.display=on?"":"none"}
  if(!on)continue;
  u.inp.value=fmt(a);
  const w=pct(Math.min(b,T1))-pct(a);
  u.bar.style.left=pct(a)+"%";u.bar.style.width=w+"%";
  u.ghost.style.left=pct(j.now)+"%";u.ghost.style.width=pct(j.now+j.min)-pct(j.now)+"%";
  let h="";const span=Math.min(b,T1)-a;
  for(const n in A)if(inNight(j,n))for(const s of A[n].segs)if(s.n>LIMIT&&s.ids.includes(j.id)&&s.a<T1)
   h+=`<i class="hot" style="left:${(s.a-a)/span*100}%;width:${(Math.min(s.b,T1)-s.a)/span*100}%"></i>`;
  if(slow&&a+j.min<T1)h+=`<i class="extra" style="width:${(a+span-(a+j.min))/span*100}%"></i>`;
  u.bar.innerHTML=h;
  u.bar.classList.toggle("wrong",j.id==="report_email"&&A.wk.gap<-1e-6);
  u.bar.setAttribute("aria-valuenow",a);
  u.bar.setAttribute("aria-valuetext",`${fmt(a)} to ${fmt(b)} UTC`);
  u.lab.textContent=`to ${fmt(b)}`;
  const in_=(1-pct(b)/100)*u.track.clientWidth<56;u.lab.style.left=in_?"auto":`calc(${pct(b)}% + 3px)`;u.lab.style.right=in_?`calc(${100-pct(a)}% + 3px)`:"auto";
 }
 for(const n in NIGHTS){
  const {s,plot}=stripUi[n];s.style.display=A[n]?"":"none";if(!A[n])continue;
  let h="";
  for(const g of A[n].segs)if(g.a<T1){const e=Math.min(g.b,T1);
   h+=`<i class="seg ${g.n>LIMIT?"hot":""}" style="left:${pct(g.a)}%;width:${pct(e)-pct(g.a)}%;height:${g.n*11}px"></i>`}
  for(const c of A[n].crowds)if(c.a<T1)h+=`<b class="num" style="left:${pct((c.a+Math.min(c.b,T1))/2)}%;bottom:${c.n*11}px">${c.n}</b>`;
  plot.innerHTML=h+`<i class="limit"><b>limit 2</b></i>`;
  plot.setAttribute("role","img");
  plot.setAttribute("aria-label",`${NIGHTS[n]}: at most ${A[n].peak} big jobs at once`);
 }
 // rules table
 const cell=(ok,t,sub)=>`<td class="${ok?"yes":"no"}"><b>${ok?"✓":"✗"} ${t}</b>${sub}</td>`;
 const ns=nights(), row=(t,fn)=>`<tr><th scope="row">${t}</th>${ns.map(n=>fn(A[n],n)).join("")}</tr>`;
 const vs=(b,due,w)=>{const d=Math.floor(due-b+1e-6);return d<0?`${mins(-d)} late in ${w}`:d?`${mins(d)} to spare in ${w}`:`just in time in ${w}`};
 $("checks").innerHTML=`<thead><tr><td></td>${ns.map(n=>`<th scope="col">${NIGHTS[n]}</th>`).join("")}</tr></thead><tbody>`+
  row("At most two big jobs at once",a=>cell(!a.crowds.length,`${a.crowds.length?`up to ${a.peak} at once`:`${a.peak} at most`}`,a.crowds.map(c=>`${c.n} at ${fmt(c.a)}–${fmt(Math.ceil(c.b-1e-6))}`).join("<br>")))+
  row("Finished at 6:00 in Gdańsk",(a,n)=>cell(a.last.b<=a.due+1e-6,`ends ${fmt(a.last.b)}`,(n==="arc"?"":vs(a.last.b,SUMMER,"summer")+"<br>")+vs(a.last.b,WINTER,"winter")))+
  row("report_email after sales_rollup",a=>cell(a.gap>=-1e-6,a.gap>=-1e-6?"in order":"too early",a.gap>=-1e-6?`${mins(a.gap)} between`:`rollup ends ${fmt(a.salesEnd)}`))+"</tbody>";
 // verdict
 const ok=ns.every(n=>A[n].ok),pre=slow?`With every job ${slow}% longer, these times`:"These times";
 $("verdict").textContent=ok?`${pre} fit`:`${pre} do not fit`;
 $("verdict").className=ok?"yes":"no";
 const late=ns.reduce((x,n)=>A[n].last.b-A[n].due>A[x].last.b-A[x].due?n:x,ns[0]);
 const L=A[late];
 if(ok)$("detail").textContent=`There are never more than two big jobs at once. The last job ends at ${fmt(L.last.b)} UTC, ${vs(L.last.b,L.due,late==="arc"?"winter":"summer")}, when 6:00 in Gdańsk is ${fmt(L.due)} UTC.`;
 else{const m=[];
  const worst=ns.filter(n=>A[n].crowds.length).sort((x,y)=>A[y].peak-A[x].peak)[0];
  if(worst){const every=A.wk.crowds.length,q=every?A.wk:A[worst];
   const c=q.crowds.reduce((x,y)=>y.b-y.a>x.b-x.a?y:x);
   m.push(`${every?"Every night":worst==="sun"?"On Sunday":"On archive night"} ${q.peak} big jobs run together, longest at ${fmt(c.a)}–${fmt(Math.ceil(c.b-1e-6))}${worst==="sun"&&A.sun.peak>q.peak?`; on Sunday it is ${A.sun.peak}`:""}.`)}
  if(L.last.b>L.due+1e-6)m.push(`${late==="wk"?"Every night":late==="sun"?"On Sunday":"On archive night"} ${L.last.j.id} ends at ${fmt(L.last.b)} UTC, ${vs(L.last.b,L.due,late==="arc"?"winter":"summer")}.`);
  if(A.wk.gap<-1e-6)m.push(`report_email starts before sales_rollup is done.`);
  $("detail").textContent=m.join(" ");}
 // tolerance: first whole percent that breaks
 let p=0;while(p<=100&&fits(p))p++;
 if(!p)$("tol").textContent="No room for a slow night: the plan already breaks a rule at average times.";
 else if(p>100)$("tol").textContent="The plan still works when every job takes twice as long.";
 else{const n=ns.find(n=>!analyse(n,p).ok),a=analyse(n,p);
  const why=a.crowds.length?`${[...a.crowds[0].ids].join(", ")} run together at ${fmt(a.crowds[0].a)}`:a.gap<-1e-6?"report_email starts before sales_rollup is done":`${a.last.j.id} ends after 6:00 in Gdańsk`;
  $("tol").textContent=`Your minutes are averages. The plan works up to ${p-1}% longer jobs. At ${p}%, ${n==="wk"?"every night":n==="sun"?"on Sunday":"on archive night"}, ${why}.`}
 // crontab
 $("cron").innerHTML=cronLines().map(l=>{const t=l.t.replace(/&/g,"&amp;");return`<span class="l">${l.was?`<span class="ch">${t}</span><span class="was">${" ".repeat(Math.max(2,32-l.t.length))}was ${l.was}</span>`:t}</span>`}).join("");
 const N=[];
 N.push("The names stand for your real commands. Take only the five time fields.");
 const early=JOBS.filter(j=>!j.only&&S.start[j.id]<0).map(j=>j.id);
 if(early.length)N.push(`${early.join(", ")} ${early.length>1?"start":"starts"} before midnight UTC, so the run has the date of the day before. Check this if file names use the date.`);
 if(S.start.vacuum_tables<0)N.push("vacuum_tables starts before midnight UTC, so its day is 6 (Saturday) to be done for Sunday morning.");
 if(S.arc)N.push("Keep the date test in front of archive_year. Without it the job runs on all seven days, 1 to 7 February.");
 $("notes").innerHTML=N.map(t=>`<li>${t}</li>`).join("");
 $("slowOut").textContent=slow?`+${slow}%`:"0%";
 $("undo").disabled=!hist.length;$("err").textContent="";
 const same=k=>JOBS.every(j=>S.start[j.id]===j[k]);
 $("loadNow").disabled=same("now");$("loadSug").disabled=same("sug");
 try{localStorage.setItem(KEY,JSON.stringify(S))}catch{}
}
const IDLE="Point at the timeline to see what runs at that minute.";
$("readout").textContent=IDLE;
$("chart").addEventListener("pointermove",e=>{
 const r=$("overlay").getBoundingClientRect(),x=(e.clientX-r.left)/r.width;
 if(x<0||x>1)return leave();
 const t=Math.min(T1,Math.round((T0+x*(T1-T0))/5)*5);
 $("cross").hidden=false;$("cross").style.left=pct(t)+"%";
 const runs=JOBS.filter(j=>(j.only!=="arc"||S.arc)&&S.start[j.id]<=t&&S.start[j.id]+j.min*(1+slow/100)>t)
  .map(j=>j.id+(j.only==="sun"?" (Sunday)":j.only==="arc"?" (archive night)":""));
 $("readout").textContent=`${fmt(t)} UTC is ${fmt(t+60)} in Gdańsk in winter, ${fmt(t+120)} in summer. Running: ${runs.join(", ")||"only price_feed"}.`;
});
const leave=()=>{$("cross").hidden=true;$("readout").textContent=IDLE};
$("chart").addEventListener("pointerleave",leave);
const load=k=>{save();S.start=preset(k);render()};
$("loadNow").onclick=()=>load("now");$("loadSug").onclick=()=>load("sug");
$("undo").onclick=()=>{if(hist.length){S=JSON.parse(hist.pop());render()}};
$("slow").oninput=e=>{slow=+e.target.value;render()};
$("slow").value=0;
$("copy").onclick=async()=>{
 const text=cronLines().map(l=>l.t).join("\n")+"\n";let ok=true;
 try{await navigator.clipboard.writeText(text)}
 catch{const t=document.createElement("textarea");t.value=text;document.body.append(t);t.select();ok=document.execCommand("copy");t.remove()}
 $("copy").textContent=ok?"Copied":"Copy failed, select the text";
 setTimeout(()=>$("copy").textContent="Copy lines",2000);
};
render();
addEventListener("resize",render);
