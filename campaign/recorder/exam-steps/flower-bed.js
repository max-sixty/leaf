// The gardener: looks for colour in the gap months, adds plants, takes one out, changes their mind, comes back later.
const info=()=>page.evaluate(()=>[...document.querySelectorAll("lf-playground *")].filter(e=>!e.children.length&&/selected|in flower|without flowers|placed/i.test(e.textContent)&&e.checkVisibility()).map(e=>e.textContent.trim().slice(0,40)));
t.a=await info(); await page.getByRole("button",{name:"Previous month"}).click({clickCount:4,delay:30}); await page.waitForTimeout(300); await shot(tag+"f1");
t.month=(await vals()).month; await page.getByPlaceholder("Find a plant…").click(); await page.keyboard.type("hel",{delay:80}); await page.waitForTimeout(300); await shot(tag+"f2");
const boxes=page.locator("#bed-form label input[type=checkbox]:visible"); t.found=await boxes.count(); if(t.found){await boxes.first().click(); await page.waitForTimeout(300);} t.b=await info(); await shot(tag+"f3");
const r=revise(h=>h.replace("Choose plants, then see","Choose plants in the list, then see")); await page.getByPlaceholder("Find a plant…").click(); await page.keyboard.press("Control+a"); await page.keyboard.type("salvia",{delay:120}); await r; await page.waitForTimeout(900);
t.q=await page.getByPlaceholder("Find a plant…").inputValue(); t.f=await focus(); t.c=await info();
await page.keyboard.press("Control+a"); await page.keyboard.press("Backspace"); await page.getByRole("button",{name:"In flower",exact:true}).click(); await page.waitForTimeout(300); await shot(tag+"f4"); t.d=await info(); const v1=JSON.stringify(await vals());
await page.reload(); await page.waitForTimeout(2000); t.e=await info(); t.same=v1===JSON.stringify(await vals()); await shot(tag+"f5"); t.errors=errors; return t;
