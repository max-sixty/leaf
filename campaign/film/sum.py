import json,sys,collections
for t in sys.argv[1:]:
    r=json.load(open(f"{sys.path[0]}/out/{t}.json"))
    print("==",t,"controls",r.get("controls"),"acts",len(r["acts"]))
    for a in r["acts"]:
        fs=a.get("found") or []
        if not fs and not a.get("error"): continue
        mv=[f for f in fs if f["kind"]=="moves"]; rest=[f for f in fs if f["kind"]!="moves"]
        print(f" {a['i']:>2} {a['tag']}/{a.get('type','')} «{a['name'][:34]}»",a.get("error","")[:120])
        if mv: print("      moves",len(mv),"controls, by up to",max(f["by"] for f in mv),"e.g.",mv[0]["el"][-50:])
        for f in rest[:5]: print("     ",{k:(v[-60:] if isinstance(v,str) else v) for k,v in f.items()})
        if len(rest)>5: print("      …",len(rest)-5,"more")
