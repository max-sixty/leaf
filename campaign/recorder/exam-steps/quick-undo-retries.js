// The retry page: an earlier act recorded, then a preset, Reset or a version, and Ctrl+Z `d` ms later.
t.rows=[]; const form=page.locator("#policy-form");
const now=async()=>{const v=await vals();return [v.retry_count,v.base_delay_ms,v.deadline_s,v.jitter].join("/")};
const apply=page.getByRole("button",{name:"Apply policy to config",exact:true});
await apply.click(); await page.waitForTimeout(1500);
for (const how of ["preset","reset","sent"]) for (const d of [150,500,1500]) {
  const el= how==="preset"?page.getByRole("button",{name:/Fail fast/}).first():how==="sent"?sentRow:form.locator("button[type=reset]");
  if(!(await el.count())) continue;
  await page.locator("#deadline_s").focus(); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(1500);
  await page.locator("#retry_count").focus(); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(1900);
  const before=await now(); await el.click(); await page.waitForTimeout(d); const did=await now(); await page.keyboard.press("Control+z"); await page.waitForTimeout(900);
  const u=await now(); t.rows.push([how,d,"had",before,"pressed",did,"undo",u,u===before?"ok":"WRONG"].join("  "));
}
return t;
