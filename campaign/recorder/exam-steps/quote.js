await page.locator("#rate").fill("52"); await page.locator("#customer").fill("Mrs Patel");
t.send=await dbl(page.getByRole("button",{name:"Send for a PDF"})); await shot(tag+"q2"); t.f1=await focus();
await page.locator("#price-type label").nth(1).click(); await page.waitForTimeout(300);
await page.locator("#contact").click(); await page.keyboard.type("07700 900");
const p=answer("Done: the PDF is ready for Mrs Patel."); await page.keyboard.type("123 ",{delay:60}); t.ans=(await p).slice(0,80);
const r=revise(h=>h.replace("Only you see these settings.","Only you see these settings. The PDF for Mrs Patel is ready in the chat."));
await page.keyboard.type("hale@example.com",{delay:80}); await r; await page.waitForTimeout(1200);
t.contact=await page.locator("#contact").inputValue(); t.f2=await focus(); t.price=(await vals()).price; t.errors=errors; await shot(tag+"q3");
if(await sentRow.count()){t.row=await sentRow.innerText(); await sentRow.click(); await page.waitForTimeout(500); const b=await vals(); t.back=[b.price,b.contact,b.customer,b.rate]; await shot(tag+"q4"); t.f3=await focus();
await page.keyboard.press("Control+z"); await page.waitForTimeout(500); const u=await vals(); t.undone=[u.price,u.contact]; await shot(tag+"q5");}
t.resend=await dbl(page.getByRole("button",{name:"Send for a PDF"})); t.k=await kinds(); return t;
