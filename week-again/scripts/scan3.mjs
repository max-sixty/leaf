// Fault 3 by where the first box's words stand in the window: one line per height.
import { Leaf, open, closeAll, key, at, settle, sleep, DEEP } from "./lib.mjs";
const [tree="new",eng="chromium",from="100",to="700",step="75"]=process.argv.slice(2);
const l=await new Leaf(tree).start(); const ys=[]; for(let y=+from;y<=+to;y+=+step)ys.push(y);
const out={};
await Promise.all([0,1,2].map(async()=>{while(ys.length){const y=ys.shift(); const p=await open(l,eng,{init:DEEP});
let b=await at(p,"Note 5 stands here"); await p.mouse.move(1200,500); await p.mouse.wheel(0,b.y-y); await settle(p,300); b=await at(p,"Note 5 stands here");
await p.mouse.move(b.x+1,b.y); await p.mouse.down(); await p.mouse.move(b.right-1,b.y,{steps:12}); await p.mouse.up(); await sleep(300); await key(p,"c"); await settle(p,300);
await key(p,"Shift+Tab"); await sleep(300);
const s=()=>p.evaluate(()=>{const r=deep().find(e=>e.matches("summary.lf-diff-head")).getBoundingClientRect();const f=deep().find(e=>e.id==="lf-comment-field")?.getBoundingClientRect();return `row ${Math.round(r.top)} field ${f?Math.round(f.top):"-"} scroll ${Math.round(scrollY)} on ${active().localName}`});
const a=await s(); await key(p,"c"); await sleep(700); out[y]=`words at ${y}: ${a}  →  ${await s()}`; await p.context().close()}}));
for(const y of Object.keys(out).sort((a,b)=>a-b))console.log(out[y]); await closeAll(); await l.stop();
