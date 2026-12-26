const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const [,,u,mode]=process.argv;
const o=mode=='phone'?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1440,height:900}};
const p=await(await b.newContext(o)).newPage();await p.goto(u);await p.waitForTimeout(1500);
const r=await p.evaluate(async()=>{const f=document.querySelector('leaf-floating-panel');let hit=0,n=0,ex='';const H=document.documentElement.scrollHeight-innerHeight;
for(let y=0;y<=H;y+=40){scrollTo(0,y);await new Promise(r=>requestAnimationFrame(r));const q=f.getBoundingClientRect();n++;
let h=false;const w=document.createTreeWalker(document.querySelector('main'),4);let t;while(t=w.nextNode()){if(!t.data.trim())continue;const g=document.createRange();g.selectNodeContents(t);for(const c of g.getClientRects())if(c.right>q.left+2&&c.left<q.right-2&&c.bottom>q.top+2&&c.top<q.bottom-2){h=true;}}
if(h)hit++}const q=f.getBoundingClientRect();return {box:[q.x,q.y,q.width,q.height].map(Math.round),hit,n}});
console.log(mode,JSON.stringify(r));await p.evaluate(()=>scrollTo(0,0));await p.waitForTimeout(400);await p.screenshot({path:mode+'-'+(process.argv[4]||'x')+'.png'});await b.close()})()
