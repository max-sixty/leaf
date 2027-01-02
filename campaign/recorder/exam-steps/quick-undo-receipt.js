// The receipt: words typed and recorded, then a preset, Reset or the sent version, and Ctrl+Z.
t.rows=[]; const now=async()=>{const v=await vals();return v.reward+"|"+v.layout.length};
if(!(await sentRow.count())){await page.locator("#send").click(); await page.waitForTimeout(1500);}
for (const how of ["preset","sent","reset"]) for (const d of [150,500,1500]) {
  const el= how==="preset"?page.locator("#start-short"):how==="sent"?sentRow:page.locator("button[type=reset]");
  if(!(await el.count())) continue;
  await page.locator("#start-book").click(); await page.locator("#reward").fill(`r${how}${d}`); await page.waitForTimeout(1900);
  const before=await now(); await el.click(); await page.waitForTimeout(d); const did=await now(); await page.keyboard.press("Control+z"); await page.waitForTimeout(900);
  t.rows.push([how,d,"had",before,"pressed",did,"undo",await now()].join("  "));
}
return t;
