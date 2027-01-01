# strip.py TAG: one picture per control: away, hover, held down, just released, settled, left; cropped round the control, with the whole window small above
import json,sys,subprocess,os
T=sys.path[0]; tag=sys.argv[1]; out=f"{T}/strips/{tag}"; os.makedirs(out,exist_ok=True)
r=json.load(open(f"{T}/out/{tag}.json"))
ph=["0away","1hover","2down","3up","4settled","5left"]
for a in r["acts"]:
    if "at" not in a: continue
    x,y=map(int,a["at"]); W,H=440,330; x0=max(0,x-W//2); y0=max(0,y-H//2)
    f=[f"{T}/out/{tag}-{a['i']:02d}-{p}.png" for p in ph]
    subprocess.run(["montage"]+f+["-crop",f"{W}x{H}+{x0}+{y0}","+repage","-tile","3x2","-geometry","+8+8",f"{out}/{a['i']:02d}.png"],check=False)
print(len(os.listdir(out)))
