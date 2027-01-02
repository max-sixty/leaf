// The food bank: picks the Regular preset, edits an amount, uses the form, sends, rethinks, keeps, goes back, sends.
await page.locator("#preset-regular").click(); await page.waitForTimeout(400); await shot(tag+"d1");
await page.locator("#monthly-1").fill("5"); await page.locator("#monthly-1").press("Tab"); await page.keyboard.press("ArrowUp"); await page.waitForTimeout(200); t.f=await focus();
await page.locator("#questions-4").scrollIntoViewIfNeeded(); await page.locator("#questions-4").click(); await page.waitForTimeout(400); await shot(tag+"d2");
const keep=page.getByRole("button",{name:/Keep these settings/}); if(await keep.count()){const k=await keep.boundingBox(); await keep.click(); await page.waitForTimeout(500); const k2=await page.getByRole("button",{name:/keeping these|Keep these/}).first().boundingBox(); t.keepMoved=k2.y-k.y;} await shot(tag+"d3");
t.send=await dbl(page.getByRole("button",{name:"Build this form",exact:true})); await shot(tag+"d4");
// use the preview as a donor, and the answer and a revision land while typing
const name=page.locator("#donor-name");
if(await name.count()){await name.scrollIntoViewIfNeeded(); await name.click(); await page.keyboard.type("Ann "); const p=answer("Building it."); await page.keyboard.type("Ex",{delay:80}); await p; const r=revise(h=>h.replace("Change the choices and fill in the form as a donor would.","I am building the form you sent. Change the choices and fill in the form as a donor would.")); await page.keyboard.type("ample-Donor",{delay:90}); await r; await page.waitForTimeout(1200); t.typed=await name.inputValue(); t.f2=await focus(); await shot(tag+"d5");}
await page.locator("#first-oneoff").scrollIntoViewIfNeeded(); await page.locator("#first-oneoff").click(); await page.locator("#buys-no").click(); await page.waitForTimeout(400); t.changed=await vals(); if(await name.count())t.typed2=await name.inputValue().catch(()=>"gone");
const v=page.locator(".lf-playground-versions button"); t.versions=await v.allInnerTexts(); await shot(tag+"d6"); if(await v.count()){await v.last().click(); await page.waitForTimeout(600); t.back=await vals(); await shot(tag+"d7");}
t.resend=await dbl(page.getByRole("button",{name:"Build this form",exact:true})); t.sent=await sent(); t.k=await kinds(); t.errors=errors; return t;
