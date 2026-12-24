import json, sys, time, urllib.request
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

API='http://127.0.0.1:5000/api'; WEB='http://127.0.0.1:4173'; PW='Awadh@123'
def call(tok, method, path, body=None, headers=None):
    h={'Content-Type':'application/json', **(headers or {})}
    if tok: h['Authorization']='Bearer '+tok
    r=urllib.request.Request(API+path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        with urllib.request.urlopen(r) as x: return json.loads(x.read())
    except urllib.error.HTTPError as e: return {'status':e.code, **json.loads(e.read() or b'{}')}
def login(email): return call(None,'POST','/auth/login',{'email':email,'password':PW})['token']
gm=login('gm@awadhpalace.test'); acc=login('accounts@awadhpalace.test'); rec=login('reception@awadhpalace.test')
# real data so pages show real records
folio=[f for f in call(acc,'GET','/bills?due=true')['data'] if f['outstanding']>500][0]
call(rec,'POST',f"/bills/{folio['_id']}/payment",{'amount':600,'method':'UPI','reference':'E2E1'})
call(rec,'POST',f"/bills/{folio['_id']}/payment",{'amount':200,'method':'Cash','reference':'E2E2'})
opts=Options(); opts.add_argument('-headless'); opts.binary_location='/tmp/mamba/envs/ff/bin/firefox'
drv=webdriver.Firefox(options=opts, service=Service('/tmp/mamba/envs/ff/bin/geckodriver')); wait=WebDriverWait(drv,15)
HOOK="""if(!window.__hooked){window.__hooked=true;window.__errs=[];window.__bad=[];
const ce=console.error;console.error=function(){window.__errs.push([].map.call(arguments,String).join(' ').slice(0,300));ce.apply(console,arguments)};
window.addEventListener('error',e=>window.__errs.push('onerror '+e.message));window.addEventListener('unhandledrejection',e=>window.__errs.push('unhandled '+e.reason));
const o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){this.addEventListener('loadend',()=>{if(this.status>=400||this.status===0)window.__bad.push(this.status+' '+m+' '+u)});return o.apply(this,arguments)};}"""
results=[]; problems=[]
def check(name, cond, detail=''):
    results.append((name,bool(cond))); 
    if not cond: problems.append(f'{name} {detail}')
def sign_in(email):
    drv.get(WEB+'/login'); drv.execute_script('localStorage.clear();sessionStorage.clear()');
    drv.get(WEB+'/login'); wait.until(EC.presence_of_element_located((By.CSS_SELECTOR,'input[type=email]')))
    drv.find_element(By.CSS_SELECTOR,'input[type=email]').send_keys(email); p=drv.find_element(By.CSS_SELECTOR,'input[type=password]'); p.send_keys(PW); p.submit()
    wait.until(lambda d: '/login' not in d.current_url); time.sleep(1.2); drv.execute_script(HOOK)
def go(path):
    if drv.execute_script('return location.pathname')==path: drv.execute_script("window.history.pushState({},'',arguments[0]);window.dispatchEvent(new PopStateEvent('popstate'))", '/finance/settings' if path!='/finance/settings' else '/finance'); time.sleep(.8)
    drv.execute_script("window.history.pushState({},'',arguments[0]);window.dispatchEvent(new PopStateEvent('popstate'))", path); time.sleep(1.4)
def state(): return drv.execute_script('return {errs:window.__errs,bad:window.__bad,w:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,t:document.body.innerText}')
def dialog():
    WebDriverWait(drv,10).until(lambda d: any(x.is_displayed() for x in d.find_elements(By.CSS_SELECTOR,'[role=dialog]')))
    time.sleep(.6)
    return [d for d in drv.find_elements(By.CSS_SELECTOR,'[role=dialog]') if d.is_displayed()][-1]
def clickbtn(text, timeout=8):
    end=time.time()+timeout
    while time.time()<end:
        for b in drv.find_elements(By.XPATH, f"//button[contains(normalize-space(),'{text}')]"):
            if b.is_displayed() and b.is_enabled():
                drv.execute_script('arguments[0].scrollIntoView({block:"center"})',b); time.sleep(.2); b.click(); time.sleep(.6); return True
        time.sleep(.4)
    return False
PAGES=[('/finance','Finance dashboard'),('/finance/revenue','Revenue overview'),('/finance/payments','Payments & receipts'),('/finance/refunds','Refunds'),('/finance/expenses','Expenses'),('/finance/vendors','Vendor payables'),('/finance/budgets','Budget utilisation'),('/finance/cash','Cash counters'),('/finance/receivables','receivables'),('/finance/bank','Bank accounts'),('/finance/gst','GST report'),('/finance/pnl','Profit & loss'),('/finance/settings','Finance settings')]
try:
    for width,label in ((1280,'desktop'),(375,'mobile')):
        drv.set_window_size(width,900); sign_in('accounts@awadhpalace.test')
        for path,expect in PAGES:
            go(path); s=state(); body=s['t']
            check(f'{label} {path} renders', expect.lower() in body.lower() and 'something went wrong' not in body.lower(), body[:120].replace('\n',' '))
            check(f'{label} {path} no overflow', s['w']<=s['cw']+2, f"{s['w']}>{s['cw']}")
            check(f'{label} {path} no console errors / failed API', not s['errs'] and not s['bad'], str(s['errs'][:2])+str(s['bad'][:3]))
        if label=='desktop':
            # workflow 1: expense via UI
            go('/finance/expenses'); clickbtn('New expense'); time.sleep(.5)
            dlg=dialog()
            dlg.find_elements(By.TAG_NAME,'select')[0].send_keys('Housekeeping')
            dlg.find_element(By.CSS_SELECTOR,'input[type=number]').send_keys('321.50'); dlg.find_element(By.TAG_NAME,'textarea').send_keys('E2E cleaning supplies')
            clickbtn('Send for approval'); time.sleep(1.2); go('/finance/expenses'); time.sleep(.5)
            check('workflow: expense created via UI and listed as Requested', 'E2E cleaning supplies' in state()['t'] and 'Requested' in state()['t'])
            # approve via API as GM then record payment via UI
            ex=[e for e in call(acc,'GET','/finance/expenses')['data']['rows'] if e['description']=='E2E cleaning supplies'][0]; call(gm,'POST',f"/approvals/{ex['approval']}/approve",{})
            go('/finance/expenses'); clickbtn('Record payment'); time.sleep(.5)
            dlg=dialog(); dlg.find_element(By.TAG_NAME,'select').send_keys('Cash'); clickbtn('paid'); time.sleep(1.2)
            check('workflow: approved expense paid via UI', call(acc,'GET',f"/finance/expenses/{ex['_id']}")['data']['status']=='Paid')
            # workflow 2: refund request via UI
            go('/finance/payments'); clickbtn('Refund…'); time.sleep(.5)
            dlg=dialog(); dlg.find_element(By.CSS_SELECTOR,'input[type=number]').send_keys('50'); dlg.find_element(By.TAG_NAME,'textarea').send_keys('E2E guest overcharged'); clickbtn('Send for approval'); time.sleep(1.2)
            rf=call(acc,'GET','/finance/refunds')['data']['rows']; check('workflow: refund requested via UI (Pending Approval, linked)', any(r['reason']=='E2E guest overcharged' and r['status']=='Pending Approval' and r['approval'] for r in rf))
            go('/finance/refunds'); check('workflow: refund visible in list', 'E2E guest overcharged' in state()['t'])
            # workflow 3: cashier shift open + close via UI
            sign_in('cashier@awadhpalace.test'); go('/finance/cash'); clickbtn('Open my shift'); time.sleep(.5)
            dlg=dialog(); dlg.find_element(By.TAG_NAME,'select').send_keys('Reception'); dlg.find_element(By.CSS_SELECTOR,'input[type=number]').send_keys('500'); clickbtn('Open shift'); time.sleep(1.2)
            cash=login('cashier@awadhpalace.test'); sh=call(cash,'GET','/finance/cash/shifts')['data']; check('workflow: cashier shift opened via UI', sh['mine'] is not None)
            call(cash,'POST','/bills/'+folio['_id']+'/payment',{'amount':100,'method':'Cash','reference':'E2E3'})
            go('/finance/cash'); WebDriverWait(drv,10).until(lambda d: d.find_elements(By.CSS_SELECTOR,'tbody tr td')); drv.find_elements(By.CSS_SELECTOR,'tbody tr td')[0].click(); time.sleep(1.2)
            check('workflow: live expected cash shown (opening 500 + 100)', '600' in state()['t'])
            dr=dialog(); inp=[i for i in dr.find_elements(By.CSS_SELECTOR,'input[type=number]') if i.is_displayed()][0]; drv.execute_script('arguments[0].scrollIntoView({block:"center"})',inp); time.sleep(.3); inp.click(); inp.send_keys('590'); clickbtn('Close shift'); time.sleep(1.5)
            shifts=call(cash,'GET','/finance/cash/shifts')['data']['rows']; check('workflow: shift closed as Shortage 10.00', shifts[0]['result']=='Shortage' and shifts[0]['differenceMinor']==-1000, str(shifts[0]))
            s=state(); check('workflow: no console errors / failed API during workflows', not s['errs'] and not [b for b in s['bad'] if not b.startswith('409')], str(s['errs'][:2])+str(s['bad'][:4]))
        # permissions in nav
    sign_in('reception@awadhpalace.test'); go('/finance/revenue'); check('receptionist is blocked from finance pages', 'finance' not in state()['t'].lower() or 'not authori' in state()['t'].lower() or 'access' in state()['t'].lower() or '/finance' not in drv.current_url, state()['t'][:100])
    nav=drv.execute_script("return [...document.querySelectorAll('nav a')].map(a=>a.textContent).join('|')"); check('receptionist sidebar has no Finance group', 'Finance dashboard' not in nav and 'Profit & loss' not in nav)
except Exception as e:
    import traceback; problems.append('SCRIPT ERROR '+repr(e)[:200]+' '+traceback.format_exc().split('e2e.py')[-1][:200]); drv.save_screenshot('/tmp/fail.png')
finally:
    drv.quit()
ok=sum(1 for _,c in results if c); print(f'BROWSER CHECKS: {ok}/{len(results)} passed')
for p in problems: print('FAIL:',p)
