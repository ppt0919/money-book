import {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';

let server,browser,origin;
before(async()=>{
  server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    const file=path==='/'?'/index.html':path;
    const types={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.html':'text/html','.webmanifest':'application/manifest+json'};
    try{
      const data=await readFile('dist'+file);
      res.writeHead(200,{'Content-Type':types[extname(file)]+';charset=utf-8'}).end(data);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-dev-shm-usage']});
});
after(async()=>{server?.close();await browser?.close();});
const ledgerId='first';
const old={currentLedger:ledgerId,ledgers:[{id:ledgerId,name:'一'},{id:'second',name:'二'}],
 accounts:[{id:'cash',type:'cash',name:'现金',init:2000,ledgerId},{id:'wx',name:'零钱',type:'wechat',init:100,ledgerId}],
 transfers:[{id:'move',fromId:'cash',toId:'wx',amount:50,date:'2025-01-01',ledgerId}],
 transactions:[{id:'t',categoryId:'transport',type:'expense',amount:5,note:'公交',date:'2025-01-01',ledgerId,accountId:'cash'},
 {id:'t2',categoryId:'salary',type:'income',amount:11,date:'2025-01-01',ledgerId:'second'}]};
async function fixture(t,seed,shortcut='',options={},native=false,insets=null){
  const context=await browser.newContext({viewport:{width:360,height:740},...options});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.setDefaultTimeout(6000);
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);});
  await context.route(/^https:\/\//,r=>r.abort());
  await page.addInitScript(seed=>{
    if(!localStorage.getItem('seed')){
      localStorage.setItem('seed','1');
      localStorage.setItem('update.auto','off');
      if(seed)localStorage.setItem('moneybook.v1',JSON.stringify(seed));
    }
  },seed);
  if(native)await page.addInitScript(({os,insets})=>{
    const takeAction=()=>{
      const value=sessionStorage.getItem('mock.action')||'';
      sessionStorage.removeItem('mock.action');
      return value;
    };
    const records=JSON.parse(sessionStorage.getItem('mock.records')||'{}');
    window.handlers={};
    if(os==='android')window.NativeBridge={legacyData:()=>'{}',startLegacyRead(){},takeAction,syncRecurring(){}};
    if(os==='android' && insets)window.NativeBridge.setSystemBars=dark=>{
      window.barTheme=dark?'dark':'light';
      window.onBookInsets(...insets);
    };
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>os,Plugins:{
      App:{addListener(name,cb){handlers[name]=cb;},exitApp(){window.exitRequested=true;}},
      Network:{addListener(name,cb){handlers[name]=cb;}},
      BookStorage:{
        takeAction:async()=>({entry:takeAction()==='entry'}),
        read:async()=>({records:{...records}}),
        write:async({values,remove,expected})=>{
          if(window.failWrite)throw Error('full');
          if(expected!==-1 && expected!==Number(records.rev||0))throw Error('另一窗口已修改账本');
          Object.assign(records,values);for(const k of remove)delete records[k];
          sessionStorage.setItem('mock.records',JSON.stringify(records));
        }
      }
    }};
  },{os:native===true?'android':native,insets});
  await page.goto(origin+'/'+shortcut);
  await page.waitForSelector('#app[data-screen]');
  return page;
}
const keys=async(p,s)=>{for(const d of s)await p.click('[data-k="'+d+'"]');};
const stable=p=>p.waitForFunction(()=>!writing && !isEntering());

const modalClosed=p=>p.waitForFunction(()=>!writing && document.querySelector('#modalRoot').classList.contains('hidden'));
const tab=(p,name)=>p.click('[data-tab="'+name+'"]');
const failNextWrite=(p,key='rev')=>p.evaluate(key=>{
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(value,name){
    if(!String(name).startsWith(key))return put.apply(this,arguments);
    IDBObjectStore.prototype.put=put;
    throw new DOMException('full','QuotaExceededError');
  };
},key);
export {browser,origin,ledgerId,old,fixture,keys,stable,modalClosed,tab,failNextWrite};
