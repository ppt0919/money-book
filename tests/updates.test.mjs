import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('安卓资源签名、兼容性、Wi-Fi、校验和、冷启动与禁止自动安装',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const js=readFileSync('01-web/js/updates.js','utf8').replace('__MONEYBOOK_PUBLIC_KEY__',pub);
  const storage=new Map();
  const localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const native=readFileSync('01-web/js/app.js','utf8').match(/const APP_VERSION = '([\d.]+)'/)[1];
  const base={app:'com.kern.moneybook',target:'android',native,schema:2,type:'resources',
    build:2,sha256:'a'.repeat(64),notes:'外观',url:'https://github.com/ppt0919/money-book/releases/download/web-2/web.zip'};
  function manifest(changes={}){
    const payload=Buffer.from(JSON.stringify({...base,...changes}));
    return payload.toString('base64')+'.'+sign('sha256',payload,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  }
  let raw=manifest(), network='cellular',downloads=0, activations=0;
  const bundle={id:'test',checksum:'bad'};
  const plugins={Network:{getStatus:()=>({connected:true,connectionType:network})},
    CapacitorUpdater:{download:async()=>{downloads++;return bundle;},list:()=>({bundles:[bundle]}),set:()=>{activations++;}}};
  const api=runInNewContext(js+';Updates',{
    crypto:webcrypto,TextDecoder,atob,localStorage,document:{querySelector:()=>null},
    Platform:{android:true,plugins},navigator:{onLine:true},AbortSignal,APP_VERSION:native,SCHEMA_VERSION:2,
    setTimeout:()=>0,clearTimeout,todayStr:()=>'2026-01-01',isEntering:()=>false,toast:()=>{},
    fetch:async()=>({ok:true,json:()=>[{tag_name:'web-2',assets:[{name:'web.zip'}],body:'moneybook-'+native+':'+raw}]})
  });
  await api.check(true);assert.equal(downloads,0);
  network='wifi';
  for(const invalid of [manifest({schema:3}),manifest({native:'0.02'}),manifest({url:'https://example.org/web.zip'}),raw.slice(0,-4)+'AAAA']){
    raw=invalid;await api.check(true);
  }
  assert.equal(downloads,0);
  raw=manifest();
  storage.set('update.download','off');
  await api.check(true);assert.equal(downloads,0);
  storage.delete('update.download');
  storage.set('update.wifi','off');
  await api.check(true);assert.equal(downloads,0);
  storage.delete('update.wifi');
  await api.check(true);
  assert.equal(downloads,1);
  assert.equal(await api.activate(),false);
  bundle.checksum=base.sha256;
  await api.check(true);
  assert.equal(downloads,2);
  assert.equal(activations,0);
  assert.equal(await api.activate(),true);
  assert.equal(await api.activate(),false);
  assert.equal(activations,1);
});

test('冷启动拒绝旧资源，启动超时回退后跳过失败版本并保留账本和草稿',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const source=readFileSync('01-web/js/updates.js','utf8').replace('__MONEYBOOK_PUBLIC_KEY__',pub);
  const records=new Map([['update.download','on'],['moneybook.draft:first:new','13+'],['moneybook.v1','original']]);
  const localStorage={getItem:k=>records.get(k),setItem:(k,v)=>records.set(k,String(v)),removeItem:k=>records.delete(k)};
  const releases=[], bundles=[], activated=[];
  let failure=null;
  const plugins={Network:{getStatus:async()=>({connected:true,connectionType:'wifi'})},CapacitorUpdater:{
    download:async({version,checksum})=>{
      const bundle={id:'bundle-'+version,version,checksum,status:'pending'};
      bundles.push(bundle);return bundle;
    },
    list:async()=>({bundles}),
    getFailedUpdate:async()=>{const result=failure;failure=null;return result;},
    set:async({id})=>{activated.push(id);}
  }};
  function publish(build){
    const info={app:'com.kern.moneybook',type:'resources',target:'android',native:'0.03',
      schema:2,build,sha256:'a'.repeat(64),url:'https://github.com/ppt0919/money-book/releases/download/web-'+build+'/web.zip'};
    const data=Buffer.from(JSON.stringify(info));
    const raw=data.toString('base64')+'.'+sign('sha256',data,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
    releases.push({tag_name:'web-'+build,assets:[{name:'web.zip'}],body:'moneybook-0.03:'+raw});
    return raw;
  }
  function boot(){
    return runInNewContext(source+';Updates',{Platform:{android:true,plugins},localStorage,atob,TextDecoder,
      crypto:webcrypto,document:{querySelector:()=>null},navigator:{onLine:true},AbortSignal,
      APP_VERSION:'0.03',SCHEMA_VERSION:2,clearTimeout,setTimeout:()=>0,todayStr:()=>'2026-12-26',
      fetch:async()=>({ok:true,json:()=>releases})});
  }
  const retired=publish(1);
  records.set('update.pending',JSON.stringify({id:'old',raw:retired}));
  assert.equal(await boot().activate(),false);
  await boot().check(true);
  assert.equal(bundles.length,0);
  publish(2);
  await boot().check(true);
  assert.equal(await boot().activate(),true);
  assert.deepEqual(activated,['bundle-web-2']);
  // Native watchdog has restored the previous bundle on a missed startup confirmation.
  failure={bundle:{...bundles[0],status:'error'}};
  const restored=boot();
  assert.equal(await restored.activate(),false);
  await restored.check(true);
  await boot().check(true);
  assert.equal(bundles.length,1);
  assert.equal(records.get('update.pending'),undefined);
  assert.equal(records.get('moneybook.v1'),'original');
  assert.equal(records.get('moneybook.draft:first:new'),'13+');
  publish(3);
  await boot().check(true);
  assert.equal(bundles.length,2);
  assert.equal(await boot().activate(),true);
  assert.deepEqual(activated,['bundle-web-2','bundle-web-3']);
});
