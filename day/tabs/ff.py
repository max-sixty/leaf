"""The person's Firefox: a stock build with real tabs under Xvfb and openbox. Keys and presses are X events (xdotool); Marionette only reads and photographs."""
import subprocess,time,os,pathlib,json,re,io,base64,sys,zipfile
from marionette_driver.marionette import Marionette
from marionette_driver.addons import Addons
B='/srv/day'
PREFS={'browser.shell.checkDefaultBrowser':False,'browser.startup.homepage_override.mstone':'ignore','datareporting.policy.dataSubmissionEnabled':False,'browser.aboutwelcome.enabled':False,'app.update.enabled':False,'browser.tabs.warnOnClose':False,'browser.sessionstore.resume_from_crash':True,'browser.sessionstore.interval':15000,'network.proxy.type':0,'toolkit.telemetry.enabled':False,'extensions.autoDisableScopes':0,'browser.startup.page':3,'browser.tabs.closeWindowWithLastTab':False,'sidebar.revamp':False,'browser.toolbars.bookmarks.visibility':'never','trailhead.firstrun.didSeeAboutWelcome':True,'browser.preonboarding.enabled':False,'termsofuse.bypassNotification':True,'dom.disable_beforeunload':False}
def addon():
    p=f'{B}/mar/person.xpi'
    with zipfile.ZipFile(p,'w') as z:
        z.writestr('manifest.json',json.dumps({'manifest_version':3,'name':'person','version':'1','browser_specific_settings':{'gecko':{'id':'person@day.invalid'}},'host_permissions':['<all_urls>'],'content_scripts':[{'matches':['http://*/*'],'js':['p.js'],'run_at':'document_start','world':'MAIN','all_frames':True}]}))
        z.writestr('p.js','Object.defineProperty(Navigator.prototype,"webdriver",{get:()=>false});')
    return p
class FF:
    def __init__(s,name='day',port=2901,display=':77'):
        s.name,s.port,s.display=name,port,display; s.env={k:v for k,v in os.environ.items() if 'proxy' not in k.lower()}; s.env.update(DISPLAY=display,MOZ_REMOTE_ALLOW_SYSTEM_ACCESS='1'); s.tabs={}
    def x(s):
        if not os.path.exists('/tmp/.X11-unix/X'+s.display[1:]):
            subprocess.Popen(['Xvfb',s.display,'-screen','0','1440x900x24'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True); time.sleep(1.5)
            subprocess.Popen(['openbox'],env=s.env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True); time.sleep(.5)
    def start(s):
        s.x(); prof=pathlib.Path(f'{B}/mar/profile-{s.name}'); prof.mkdir(exist_ok=True,parents=True)
        (prof/'user.js').write_text('\n'.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});' for k,v in {**PREFS,'marionette.port':s.port}.items()))
        s.p=subprocess.Popen([f'{B}/cf/ff/bin/FirefoxApp/firefox','--marionette','--no-remote','--profile',str(prof),'--width','1440','--height','900'],env=s.env,stdout=subprocess.DEVNULL,stderr=open(f'{B}/mar/{s.name}.err','w'),start_new_session=True)
        s.connect(); Addons(s.m).install(addon(),temp=True); return s
    def connect(s):
        import socket
        for _ in range(120):
            try: socket.create_connection(('127.0.0.1',s.port),1).close(); break
            except OSError: time.sleep(.25)
        s.m=Marionette(host='127.0.0.1',port=s.port); s.m.start_session({'unhandledPromptBehavior':'ignore'}); s.m.timeout.script=30
    # --- the hand
    def xd(s,*a): subprocess.run(['xdotool',*map(str,a)],env=s.env,check=True)
    def key(s,*k,ms=40): s.xd('key','--clearmodifiers','--delay',ms,*k)
    def type(s,t,ms=45): s.xd('type','--delay',ms,'--',t)
    def off(s):
        with s.m.using_context('chrome'): return s.m.execute_script("const b=gBrowser.selectedBrowser.getBoundingClientRect();return [window.mozInnerScreenX+b.x,window.mozInnerScreenY+b.y]")
    def at(s,x,y): o=s.off(); return int(o[0]+x),int(o[1]+y)
    def move(s,x,y): s.xd('mousemove',*s.at(x,y))
    def click(s,x,y,n=1): s.xd('mousemove',*s.at(x,y)); time.sleep(.05); s.xd('click','--repeat',n,'--delay',110,1)
    def drag(s,x,y,x2,y2):
        s.xd('mousemove',*s.at(x,y)); s.xd('mousedown',1); time.sleep(.05)
        for i in range(1,11): s.xd('mousemove',*s.at(x+(x2-x)*i/10,y+(y2-y)*i/10)); time.sleep(.02)
        s.xd('mouseup',1)
    def wheel(s,n): s.xd('click','--repeat',abs(n),'--delay',30,5 if n>0 else 4)
    # --- tabs. go() presses Alt+N as a person does; the driver then follows
    def order(s):
        with s.m.using_context('chrome'): return s.m.execute_script("return gBrowser.tabs.map(t=>[t.label,t.linkedBrowser.currentURI.spec,t.selected,t.hasAttribute('pending')])")
    def follow(s):
        with s.m.using_context('chrome'): n=s.m.execute_script("return gBrowser.selectedTab._tPos")
        with s.m.using_context('chrome'): i=s.m.execute_script("return String(gBrowser.selectedBrowser.browserId)")
        hs=s.m.window_handles
        for h in hs:
            s.m.switch_to_window(h,focus=False)
            try:
                if s.m.execute_script("return document.visibilityState",sandbox=None)=='visible': return n
            except Exception: pass
        return n
    def nth(s,n): s.key(f'alt+{n}'); time.sleep(.05); return s.follow()
    def open(s,url): s.key('ctrl+t'); time.sleep(.5); s.type(url,ms=4); s.key('Return'); time.sleep(.3); s.follow()
    # --- the eye
    def js(s,code,*a): return s.m.execute_script(code,script_args=a,sandbox=None)
    def pic(s,path,full=True):
        "the whole screen, as the person has it"
        subprocess.run(['import','-window','root',path],env=s.env,check=False)
