// customer,plan,calls_30d,last_call,endpoints,note: as supplied, 22 Nov to 21 Dec 2026
const CSV = `smoke-tests,-,412880,2026-12-21,labels rates track,ours
Brennholt Versand,enterprise,188204,2026-12-21,labels rates,
Osterlund & Vik,enterprise,96311,2026-12-21,labels track manifests,own contract 180 days notice
Tamsin Rowe Ceramics,free,14,2026-12-02,labels,
Parcelwright,business,71950,2026-12-21,labels rates track,
Kestrel Yard,business,40118,2026-12-21,labels,
Maison Delorge,enterprise,39777,2026-12-20,labels rates manifests,
Fjellpost Sport,business,31006,2026-12-21,labels track,
Quillon Books,business,28412,2026-12-21,labels rates,
Ludo & Fils,business,22390,2026-12-19,labels,
Aldermoor Tea,business,19874,2026-12-21,labels track,
Wiesenthaler Fahrradteile,business,18222,2026-12-21,labels rates track,
Norrgard Yarns,business,15038,2026-12-21,labels,
Copperline Tools,enterprise,12604,2026-12-21,track,moved labels to v2 in nov
Petrossa Wines,business,11417,2026-12-18,labels manifests,
Halvard Outdoor,business,9860,2026-12-21,labels rates,
Bramblecombe Toys,business,9122,2026-12-21,labels,
Studio Okkerse,free,7015,2026-12-21,labels rates,over the free limit
Verhagen Pet Supply,business,6904,2026-12-21,labels track,
HALVARD OUTDOOR AS,enterprise,6530,2026-12-21,labels manifests,
Teodora Shoes,business,5511,2026-12-20,labels,
Pikkarainen Coffee,business,4876,2026-12-21,labels rates,
Loom & Ladder,business,4208,2026-12-17,labels,
Grauwacke Mineralien,business,3990,2026-12-21,labels,
Sablier Watches,enterprise,3642,2026-11-30,rates,
Dunmarrow Seeds,free,2871,2026-12-21,labels,
Ostrava Vinyl,free,2204,2026-12-21,labels track,
Corvo Skate,business,1987,2026-12-14,labels,
Hexham Model Rail,free,1730,2026-12-21,labels,
Papeterie Voisin,free,1406,2026-12-20,labels rates,
Zandstra Lighting,business,1212,2026-12-21,labels,
Moth & Marrow,free,988,2026-12-19,labels,
Tiber Leather,free,871,2026-12-21,labels,
Oskar Lind Frames,free,640,2026-12-16,labels,
Bellwether Candles,free,602,2026-12-21,labels track,
Kaneko Knives,business,455,2026-12-09,labels manifests,
Rook Lane Games,free,391,2026-12-21,labels,
Sundby Kayaks,free,377,2026-12-12,rates,
Gwendraeth Honey,free,214,2026-12-20,labels,
Albrecht Orgelbau,free,163,2026-12-10,labels,
Three Rivers Fly,free,120,2026-12-21,labels,
Marchetti Violins,free,77,2026-12-08,labels,
Pluimen Hats,free,51,2026-12-15,labels,
Inkwell & Daughters,free,38,2026-12-19,rates,
Foxhole Records,free,22,2026-12-11,labels,
Yarrow Apothecary,free,9,2026-11-25,labels,`;
const ROWS = CSV.split("\n").map(l => {
  const [name, plan, calls, last, uses, note] = l.split(",");
  return { name, plan, calls: +calls, last, uses: uses.split(" "), note };
});
