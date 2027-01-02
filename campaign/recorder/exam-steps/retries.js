// The developer: rides out the outage, thinks it too slow, keeps one, sends, and the answer and a revision land mid-slider.
await page.getByRole("button",{name:/Ride out 20s/}).first().click(); await page.waitForTimeout(400);
const keep=page.getByRole("button",{name:/Keep these settings/}); if(await keep.count()){await keep.click(); await page.waitForTimeout(500);}
await page.locator("#retry_count").focus(); await page.keyboard.press("ArrowLeft"); await page.locator("#jitter-full").click(); await page.waitForTimeout(300);
t.send=await dbl(page.getByRole("button",{name:"Apply policy to config",exact:true}));
const s=page.locator("#deadline_s"); await s.scrollIntoViewIfNeeded(); const b=await s.boundingBox(); const x0=await s.evaluate(e=>(e.value-e.min)/(e.max-e.min));
await page.mouse.move(b.x+9+(b.width-18)*x0,b.y+b.height/2); await page.mouse.down(); await page.mouse.move(b.x+b.width*.5,b.y+b.height/2,{steps:3}); const p=answer("Written to the config."); await p;
await revise(h=>h.replace("A customer clicks Pay right as","The config now holds your policy. A customer clicks Pay right as")); await page.waitForTimeout(900); const b2=await s.boundingBox(); t.heldMoved=b2.y-b.y; await page.mouse.move(b.x+b.width*.3,b.y+b.height/2,{steps:3}); await page.mouse.up(); await page.waitForTimeout(900);
t.after=await vals(); t.errors=errors; await shot(tag+"t1");
const v=page.locator(".lf-playground-versions button"); t.versions=(await v.allInnerTexts()).map(x=>x.slice(0,90)); if(await v.count()){await v.last().click(); await page.waitForTimeout(1200); t.back=await vals();}
t.resend=await dbl(page.getByRole("button",{name:"Apply policy to config",exact:true})); t.sent=(await sent()).values; t.k=await kinds(); return t;
