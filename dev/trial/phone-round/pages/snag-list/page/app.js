
function draw(){
  let left=0;
  document.querySelectorAll('.room').forEach(r=>{
    const n=r.querySelectorAll('.snag').length-r.querySelectorAll('.opts input:checked').length;
    left+=n;
    const el=document.querySelector(`.rooms a[data-room="${r.id}"] .n`), t=n?String(n):'✓';
    if(el.textContent!==t) el.textContent=t;
  });
  const t=left?`${left} of 26 not marked yet. You can still send; I'll treat those as not checked.`:'All 26 marked.';
  const c=document.getElementById('left'); if(c.textContent!==t) c.textContent=t;
}
document.body.addEventListener('input',e=>{if(e.target.closest('#snags'))draw()});
document.addEventListener('lf-page-interface',draw);
draw();
