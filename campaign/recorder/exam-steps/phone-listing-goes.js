const READ='#our-words',TOPS=[300,30,-60,-150],TAPS=["#opening-place","#tone-warm","#opening-room","#tone-friendly"];
// On a phone: reading at a place in what a setting changes, then tapping settings there. Does the page go, and do the words still show?
t.rows=[]; const at=()=>page.evaluate((sel)=>{const r=document.querySelector(sel).getBoundingClientRect();const f=[...document.querySelectorAll("lf-playground form")][0].getBoundingClientRect();const foot=f.top>80?f.top:innerHeight;return {y:Math.round(scrollY),shows:Math.round(Math.max(0,Math.min(r.bottom,foot)-Math.max(r.top,0))),top:Math.round(r.top)}},READ);
let n=0; for(const top of TOPS) for(const id of TAPS){ 
 await page.evaluate(([sel,top])=>{const r=document.querySelector(sel).getBoundingClientRect();scrollBy({top:r.top-top,behavior:"instant"})},[READ,top]); await page.waitForTimeout(900);
 const l=page.locator(id); await l.evaluate(e=>{const f=e.closest("form");const s=[...f.querySelectorAll("*"),f].find(x=>x.scrollHeight>x.clientHeight+4&&/auto|scroll/.test(getComputedStyle(x).overflowY)&&x.contains(e));if(s){const a=e.getBoundingClientRect(),b=s.getBoundingClientRect();s.scrollTop+=a.top-b.top-30}}); await page.waitForTimeout(600);
 const a=await at(); const b=await l.boundingBox(); if(top===TOPS[2])await shot(tag+"g"+n+"a"); await page.touchscreen.tap(b.x+Math.min(30,b.width/2),b.y+b.height/2); await page.waitForTimeout(1100); const z=await at(); if(top===TOPS[2])await shot(tag+"g"+(n++)+"b");
 t.rows.push(`top ${top} ${id}: page ${a.y} → ${z.y}; words showing ${a.shows} → ${z.shows}px ${Math.abs(a.y-z.y)>20?"JUMPED":""} ${z.shows<20?"WORDS GONE":""}`);}
return t;
