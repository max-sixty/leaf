const {chromium}=require('playwright'),{execSync}=require('child_process'),fs=require('fs');
(async()=>{const b=await chromium.launch({args:['--disable-blink-features=AutomationControlled']});
for(const k of [1,2]){const n='ch'+k+Date.now()%10000;const u=execSync(`bash /srv/day/bin/lab.sh new sailing-spring-letter ${n}`).toString().trim();
const p=await b.newPage({viewport:{width:1440,height:900}});await p.goto(u);await p.waitForTimeout(1500);
const d=p.locator('#fees');await d.scrollIntoViewIfNeeded();await d.hover();await d.getByRole('button',{name:/^Edit/}).first().click();await p.waitForTimeout(400);await p.keyboard.press('Control+End');await p.keyboard.type(' Cheques are fine to');
const f=`/srv/day/lab-new/.local/state/leaf/pages/${n}/index.html`;fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('The term costs £184, or £165','The term costs £201, or £180'));await p.waitForTimeout(2500);
await p.keyboard.type('o.');await p.keyboard.press('Control+Enter');await p.waitForTimeout(1500);console.log((await d.innerText()).slice(0,60).replace(/\n/g,' '),'|',(await d.innerText()).includes('Cheques'));await p.close()}
await b.close()})()
