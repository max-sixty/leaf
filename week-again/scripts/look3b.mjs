// What each letter does after the box in the diff has failed to take the keyboard.
import { Leaf, open, closeAll, key, at, settle, sleep, DEEP } from "./lib.mjs";
const [tree="new",eng="chromium",words="a line here is wrong"]=process.argv.slice(2);
const l=await new Leaf(tree).start(); const p=await open(l,eng,{init:DEEP});
let b=await at(p,"Note 5 stands here"); await p.mouse.move(1200,500); await p.mouse.wheel(0,b.y-380); await settle(p); b=await at(p,"Note 5 stands here");
await p.mouse.move(b.x+1,b.y); await p.mouse.down(); await p.mouse.move(b.right-1,b.y,{steps:12}); await p.mouse.up(); await sleep(300); await key(p,"c"); await settle(p);
await key(p,"Shift+Tab"); await key(p,"c"); await sleep(700);
const s=()=>p.evaluate(()=>nameOf(active())+" holding "+JSON.stringify(active().value??null)+" | "+JSON.stringify([...document.documentElement.attributes].map(a=>a.name+"="+a.value.slice(0,20)).filter(x=>/design|mode/.test(x))));
console.log("c ->",await s());
for(const c of words){await p.keyboard.type(c,{delay:20});await sleep(160);console.log(JSON.stringify(c),await s())}
await p.screenshot({path:process.env.S+`/f3b-${eng}.png`});
await key(p,"Enter"); await sleep(900); console.log("Enter",await s()); await p.screenshot({path:process.env.S+`/f3c-${eng}.png`});
console.log((await l.events()).filter(e=>e.author==="user").map(e=>JSON.stringify(e).slice(0,400)));
await closeAll(); await l.stop();
