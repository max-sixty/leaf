// The quote page: words typed and recorded, then a press on a setting and Ctrl+Z `d` ms later.
t.rows=[];
const now=async()=>{const v=await vals();return v.contact+"|"+v.price};
for (const how of ["radio","sent"]) for (const d of [150,500,900,1500]) {
  const words=`0770${d}`;
  if (how==="sent" && !(await sentRow.count())) { if(d===150){ await page.getByRole("button",{name:"Send for a PDF",exact:true}).click(); await page.waitForTimeout(1500);} if(!(await sentRow.count())) continue; }
  await page.locator("#price-type label").nth(0).click();
  await page.locator("#contact").fill(words); await page.waitForTimeout(1900);
  const before=await now();
  if (how==="radio") await page.locator("#price-type label").nth(1).click(); else await sentRow.click();
  await page.waitForTimeout(d); await page.keyboard.press("Control+z"); await page.waitForTimeout(700);
  const once=await now(); const says=await page.evaluate(()=>[...document.querySelectorAll("*")].filter(e=>!e.children.length&&/^Undone/.test(e.textContent)).map(e=>e.textContent).join());
  if(d===500) await shot(tag+"undo-"+how);
  await page.waitForTimeout(1500); await page.keyboard.press("Control+z"); await page.waitForTimeout(700); const twice=await now();
  t.rows.push([how,d,before,once,twice,says].join("  "));
}
return t;
