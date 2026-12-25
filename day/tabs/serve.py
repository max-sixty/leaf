"""python serve.py <name> <port> <display>: keeps a window; code sent to its fifo-like socket runs here with f = the window"""
import sys,socket,io,contextlib,traceback,time,json,re,os
sys.path.insert(0,'/srv/day/bin'); import ff
name,port,disp=sys.argv[1],int(sys.argv[2]),sys.argv[3]
f=ff.FF(name,port,disp).start()
G={'f':f,'ff':ff,'time':time,'json':json,'re':re,'os':os,'sleep':time.sleep}
p=f'/srv/day/mar/{name}.sock'
if os.path.exists(p): os.unlink(p)
S=socket.socket(socket.AF_UNIX); S.bind(p); S.listen(4)
while True:
    c,_=S.accept(); code=b''
    while (d:=c.recv(65536)): code+=d
    out=io.StringIO()
    with contextlib.redirect_stdout(out):
        try:
            if os.path.exists('/srv/day/bin/hand.py'): exec(compile(open('/srv/day/bin/hand.py').read(),'hand.py','exec'),G)
            exec(compile(code.decode(),'<do>','exec'),G)
        except BaseException: traceback.print_exc(file=out)
    try: c.sendall(out.getvalue().encode())
    except OSError: pass
    c.close()
