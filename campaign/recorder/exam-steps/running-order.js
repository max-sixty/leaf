const b=await page.getByRole("button",{name:/Move Juniper Vale/}).boundingBox();
await page.mouse.move(b.x+100,b.y+30); await page.mouse.down(); await page.mouse.move(b.x+60,b.y+30,{steps:3});
await revise(h=>h.replace("Arrange 11 acts across two stages","The email drafts are ready. Arrange 11 acts across two stages")); await page.waitForTimeout(600);
await shot(tag+"o4-drag"); await page.mouse.move(400,480,{steps:8}); await page.waitForTimeout(200); await shot(tag+"o4-over"); await page.mouse.up(); await page.waitForTimeout(700);
t.v=await vals(); t.focus=await focus(); t.errors=errors; await shot(tag+"o4");
t.send=await dbl(page.locator("#share-order")); await shot(tag+"o5"); t.ans=(await answer("Drafts ready")).slice(0,60);
await page.locator("#undo-order").click(); await page.waitForTimeout(300); t.f=await focus(); t.v2=await vals(); await shot(tag+"o6");
t.resend=await dbl(page.locator("#share-order")); t.k=await kinds(); return t;
