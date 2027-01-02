await page.locator("#start-short").click(); await page.locator("#paper-58").click(); t.send=await dbl(page.locator("#send"));
await page.locator("#paper-80").click();
await page.locator("#hours").click(); await page.keyboard.press("Control+End");
const p=answer("Written for your Square till."); await page.keyboard.type("\nBank holidays closed",{delay:70}); t.ans=(await p).slice(0,80);
await page.getByRole("button",{name:"Move VAT lines down"}).hover(); await page.mouse.down();
await revise(h=>h.replace("put yours in.","put yours in. The Square template is ready.")); await page.waitForTimeout(900); await page.mouse.up(); await page.waitForTimeout(900);
t.hours=await page.locator("#hours").inputValue(); t.layout=await page.locator("#layout").inputValue(); t.focus=await focus(); t.paper=(await vals()).paper; t.errors=errors;
t.size=await page.locator("#size").innerText(); await shot(tag+"r3");
if(await sentRow.count()){await sentRow.click(); await page.waitForTimeout(500); const b=await vals(); t.back=[b.layout,b.paper,b.hours]; await shot(tag+"r4");}
t.resend=await dbl(page.locator("#send")); t.k=await kinds(); return t;
