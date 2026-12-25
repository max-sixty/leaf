const $=id=>document.getElementById(id);
const gbp=n=>"£"+Math.round(n).toLocaleString("en-GB");
const PER_GALLON=1.42*4.54609;
function draw(){
  const f=$("whatif-form"); if(!f) return;
  const extra=+f.elements.extra.value, resale=+f.elements.resale.value, miles=+f.elements.miles.value;
  const fuel=mpg=>miles*2/mpg*PER_GALLON;
  const cost={
    repair:2340+780+extra+2*(345+890)+fuel(28),
    harlows:3500+48*179.5-resale+650+2*(345+1020)+fuel(40),
    lease:29*289*1.2+Math.max(0,miles-8000)*2*.09*1.2-200+650+2*1020+fuel(42)};
  $("extra-out").textContent=gbp(extra); $("resale-out").textContent=gbp(resale);
  $("miles-out").textContent=miles.toLocaleString("en-GB");
  for(const k in cost){ $("t-"+k).textContent=gbp(cost[k]); $("b-"+k).style.setProperty("--v",cost[k]*17000/24000); }
  const names={repair:"Repairing yours",harlows:"Harlow’s",lease:"The lease"};
  const [x,y]=Object.keys(cost).sort((p,q)=>cost[p]-cost[q]);
  const gap=cost[y]-cost[x];
  const next={repair:"repairing yours",harlows:"Harlow’s",lease:"the lease"}[y];
  $("verdict").textContent=gap<100?`${names[x]} and ${next} come out level, within £100.`
    :`${names[x]} is cheapest, ${gbp(gap)} less than ${next}.`;
}
document.body.addEventListener("input",e=>{if(e.target.closest("#whatif"))draw()});
document.addEventListener("lf-page-interface",draw);
draw();
