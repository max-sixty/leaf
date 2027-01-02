// The estate agent: tries openings, settles, keeps one, sends, changes their mind, goes back, sends again.
await shot(tag+"l0"); const words=()=>page.locator("#our-words").innerText();
await page.locator("#opening-moment").click(); await page.locator("#tone-warm").click(); await page.locator("#length-long").click(); await page.waitForTimeout(400); await shot(tag+"l1"); t.warm=(await words()).slice(0,200);
const keep=page.getByRole("button",{name:/Keep these settings/}); t.canKeep=await keep.count();
if(t.canKeep){await keep.click(); await page.waitForTimeout(500);} await shot(tag+"l2");
await page.locator("#opening-facts").click(); await page.locator("#tone-plain").click(); await page.locator("#length-short").click(); await page.waitForTimeout(300);
t.send=await dbl(page.getByRole("button",{name:"Send this version",exact:true})); t.sent=(await sent()).values; await shot(tag+"l3");
await page.locator("#tone-friendly").click();
const b=await page.locator("#road-say").boundingBox(); const p=answer("Rewriting the other listings this way.");
await page.mouse.move(b.x+30,b.y+12); await page.mouse.down(); await p; await revise(h=>h.replace("Your listings all read the same,","I have your version and have started on the other listings. Your listings all read the same,")); await page.waitForTimeout(800); const b2=await page.locator("#road-say").boundingBox(); t.heldMoved=b2.y-b.y; await shot(tag+"l4held"); await page.mouse.up(); await page.waitForTimeout(900);
t.after=await vals(); await shot(tag+"l4");
const v=page.locator(".lf-playground-versions button"); t.versions=await v.allInnerTexts();
if(await v.count()>1){await v.nth(1).click(); await page.waitForTimeout(500); t.keptBack=await vals(); await shot(tag+"l5");}
t.resend=await dbl(page.getByRole("button",{name:"Send this version",exact:true})); t.sent2=(await sent()).values; await shot(tag+"l6"); t.k=await kinds(); t.errors=errors; await page.reload(); await page.waitForTimeout(1500); t.reloaded=await vals(); return t;
