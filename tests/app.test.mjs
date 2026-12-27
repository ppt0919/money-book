import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fixture,ledgerId,old,origin,keys,stable,failNextWrite} from './browser.mjs';

test('输入半截、重开、失败回滚、回车重试、编辑与撤销',async t=>{
  const p=await fixture(t,old,'?action=entry');
  assert.deepEqual(await p.locator('#catGrid span:last-child').allTextContents().then(a=>a.filter(Boolean)),['餐饮','购物','其他']);
  await p.click('#entrySummary');await p.click('[data-cat=shopping]');
  await p.fill('#noteInput','测试');
  await keys(p,'13+');
  await p.reload();
  await p.waitForSelector('#app[data-screen]');
  await p.click('#addBtn');
  assert.equal(await p.textContent('#amountShow'),'13+');
  assert.equal(await p.inputValue('#noteInput'),'测试');
  await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(()=>db.transactions.length),2);
  await p.click('[data-k=back]');
  await keys(p,'.50');
  await failNextWrite(p);
  await p.click('[data-k=save]');
  await p.waitForFunction(()=>!writing);
  assert.match(await p.textContent('#toast'),/保存失败/);
  assert.deepEqual(await p.evaluate(()=>[accountBalance('cash'),db.transactions.length,keypadExpr]),[1945,2,'13.50']);
  await p.keyboard.press('Enter');
  await stable(p);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.deepEqual(await p.evaluate(()=>[accountBalance('cash'),db.transactions.length,db.transactions.at(-1).categoryId]),[1931.5,3,'shopping']);
  await p.evaluate(()=>openAddTx({...db.transactions.at(-1),editId:db.transactions.at(-1).id,amount:'20'}));
  await p.click('[data-k=save]');await stable(p);
  assert.deepEqual(await p.evaluate(()=>[accountBalance('cash'),db.transactions.length]),[1925,3]);
  await p.click('#undoTx');
  await p.waitForFunction(()=>accountBalance('cash')===1931.5 && !writing);
});
test('空账本、分账草稿、丢弃、下滑、连续记账与长金额',async t=>{
  const p=await fixture(t,null);
  assert.match(await p.textContent('#view'),/还没有记账/);
  await p.click('#addBtn');await keys(p,'8+5');
  await p.evaluate(async()=>{closeModal();db.ledgers.push({id:'b',name:'B'});db.currentLedger='b';await save();openAddTx();});
  assert.equal(await p.textContent('#amountShow'),'0');
  await p.click('#draftActions');await p.click('#discard');
  await p.evaluate(async()=>{db.currentLedger=db.ledgers[0].id;await save();openAddTx();});
  await p.click('#draftActions');await p.click('[data-k=again]');
  await p.waitForFunction(()=>!writing&&keypadExpr==='');
  await keys(p,'23');
  const head=await p.locator('.addtx-sheet .modal-head').boundingBox();
  await p.mouse.move(170,head.y+20);await p.mouse.down();await p.mouse.move(170,head.y+120);await p.mouse.up();
  await stable(p);
  assert.deepEqual(await p.evaluate(()=>db.transactions.map(t=>t.amount)),[13,23]);
  await p.setViewportSize({width:320,height:568});
  await p.evaluate(()=>{setThemePref('dark');openAddTx({amount:'123456789012.55'});});
  assert.equal(await p.evaluate(()=>document.body.scrollWidth),320);
  await p.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||a.effect.getTiming().iterations===Infinity));
  if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/small.png'});
});
test('旧账本迁移、单账本备份、转账引用与恢复',async t=>{
  const p=await fixture(t,old);
  assert.deepEqual(await p.evaluate(()=>[
    BookStore.medium,buildBackup().data.transactions.length,db.transactions[0].categoryId,
    getCat('expense','transport').name,totalAssets(),db.transactions.length,
    normalizeImported({transactions:[{amount:1}]}).ledgers.length,
    normalizeImported(buildBackup()).accounts.length
  ]),['IndexedDB',1,'transport','其他',2095,2,1,2]);
  await p.evaluate(async()=>{
    setAIKey('test-secret');
    await BookStore.backup('day',true);
    clearCurrentLedger();await save();showHistory();
  });
  assert.equal(await p.evaluate(()=>JSON.stringify(BookStore.snapshots()).includes('test-secret')),false);
  await p.click('[data-snapshot="0:0"]');
  assert.match(await p.textContent('#modalRoot'),/支出/);
  await p.click('#__confirmOk');
  await p.waitForFunction(()=>!writing && db.transactions.length===2);
  assert.deepEqual(await p.evaluate(()=>[totalAssets(),...ledgerAccounts().map(a=>accountBalance(a.id)),db.ledgers.length]),[2095,1945,150,2]);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.equal(await p.evaluate(()=>totalAssets()),2095);
});
test('生活费 2000 预留 300、最后一天、超支、零额度、统计与小屏',async t=>{
  const p=await fixture(t,old);
  const result=await p.evaluate(async()=>{
    const d=todayStr(),period={id:'p',amount:2000,reserve:300,ledgerId:db.currentLedger,startDate:d,endDate:d,categoryBudgets:[{categoryId:'transport',amount:100},{categoryId:'other_e',amount:5}]};
    db.allowancePeriods.push(period);
    const left=()=>dailyPlan(period,allowanceStats(period),ledgerTx(db.currentLedger),d).left;
    const values=[left()];
    db.transactions.push({...db.transactions[0],id:'new',date:d,amount:1750});values.push(left());
    values.push(mergedBudgets(period.categoryBudgets)[0].amount);
    values.push(allowanceStats({...period,amount:0,reserve:0}).available);
    await save();render();return values;
  });
  assert.deepEqual(result,[1700,-50,105,0]);
  assert.match(await p.textContent('#view'),/今日已超出/);
  if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/home.png'});
  for(const tab of ['plan','stats','me','home']){
    await p.evaluate(tab=>switchTab(tab),tab);
    assert.equal(await p.evaluate(()=>document.body.scrollWidth),360);
  }
});
test('历史待确认账单可手动处理、撤销，保留原单号',async t=>{
  const seed=structuredClone(old);
  seed.ledgers[0].pendingPayments=[{id:'pending',ledgerId,type:'expense',eventId:'wechat:12345678',
    channel:'wechat',accountId:'wx',date:'2026-05-01',amount:8,note:'午饭',categoryId:'food'}];
  const p=await fixture(t,seed);
  await p.click('#reviewPay');await p.click('[data-review]');await p.click('[data-k=save]');await stable(p);
  assert.deepEqual(await p.evaluate(()=>[accountBalance('wx'),db.transactions.at(-1).eventId]),[142,'wechat:12345678']);
  await p.click('#undoTx');
  await p.waitForFunction(()=>!writing && accountBalance('wx')===150);
  assert.equal(await p.evaluate(()=>currentLedger().pendingPayments.length),1);
});

test('检查更新开关、每天一次、失败重试与大版本确认',async t=>{
  const p=await fixture(t,old,'',{},true);
  const nextTag=await p.evaluate(()=>'v'+APP_VERSION+'.1');
  let calls=0;
  await p.route('https://raw.githubusercontent.com/**',r=>r.abort());
  await p.route('https://api.github.com/**',async route=>{
    calls++;
    if(calls===1)return route.abort();
    return route.fulfill({json:calls===2?[]:[{tag_name:nextTag,assets:[{name:'app.apk'}],body:'需原生升级'}]});
  });
  await p.evaluate(()=>Updates.check());
  assert.equal(calls,0);
  await p.evaluate(()=>{Updates.page();document.querySelector('#auto').click();});
  await p.waitForFunction(()=>document.body.textContent.includes('检查失败'));
  await p.evaluate(()=>Updates.check());await p.evaluate(()=>Updates.check());
  assert.equal(calls,2);
  assert.match(await p.textContent('#modalRoot'),/已是最新/);
  await p.evaluate(()=>Updates.check(true));assert.equal(calls,3);
  assert.match(await p.textContent('#modalRoot'),/需原生升级/);
  await p.evaluate(()=>{window.open=url=>window.opened=url;window.failWrite=true;});
  await p.click('#installUpdate');
  await p.waitForFunction(()=>document.body.textContent.includes('本地备份失败'));
  assert.equal(await p.evaluate(()=>window.opened),undefined);
  await p.evaluate(()=>window.failWrite=false);
  await p.click('#installUpdate');
  await p.waitForFunction(()=>window.opened);
  assert.equal(await p.evaluate(()=>window.opened),'https://github.com/ppt0919/money-book/releases/tag/'+nextTag);
});
test('公开接口限流后使用备用清单，按数值选最新 APK 并隔离平台',async t=>{
  const release=(tag_name,extra={})=>({tag_name,assets:[{name:'test.apk'}],...extra});
  const feed={format:1,app:'com.kern.moneybook',target:'android',releases:[
    release('v0.9'),release('v0.10'),release('v0.11',{draft:true}),
    release('v0.12',{prerelease:true}),release('v0.13',{assets:[{name:'test.ipa'}]})
  ]};
  for(const android of [true,false]){
    const p=await fixture(t,old,'',{},android);
    await p.route('https://api.github.com/**',r=>r.fulfill({status:403}));
    const url='https://raw.githubusercontent.com/ppt0919/money-book/refs/heads/codex/updates/android.json';
    await p.route(url,r=>r.fulfill({json:feed}));
    await p.evaluate(async()=>{Updates.page();await Updates.check(true);});
    assert.match(await p.textContent('#modalRoot'),/v0\.10.*备用清单/);
    assert.equal(await p.locator('#installUpdate').count(),Number(android));
    await p.route(url,r=>r.fulfill({json:{...feed,target:'ios'}}));
    await p.evaluate(()=>Updates.check(true));
    assert.match(await p.textContent('#modalRoot'),/检查失败/);
  }
});
test('PWA 离线启动与本地图标',async t=>{
  const p=await fixture(t,old);
  await p.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await p.context().setOffline(true);
  await p.reload();await p.waitForSelector('#app[data-screen]');await p.click('#addBtn');
  const offline=await p.evaluate(async()=>{
    const manifest=await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
    const images=await Promise.all(manifest.icons.map(async icon=>{
      const image=new Image();image.src=icon.src;await image.decode();return image.naturalWidth;
    }));
    return [document.title,manifest.name,images,document.querySelectorAll('script[src*=croc],link[href*=croc],img[src*=croc]').length];
  });
  assert.deepEqual(offline,['小鳄有余','小鳄有余',[192,512],0]);
  assert.equal(await p.evaluate(()=>db.transactions.length),2);
});

test('安卓快捷入口和手动导入微信账单可用',async t=>{
  const p=await fixture(t,old,'',{},true);
  await p.evaluate(()=>{window.NativeBridge.takeAction=()=>'entry';window.onBookResume();});
  await p.waitForSelector('.addtx-sheet');await p.click('#draftActions');await p.click('#discard');
  await p.click('[data-tab=me]');await p.click('[data-me-nav=wxBill]');
  assert.ok(await p.isVisible('#wxBillBtn'));
});

test('Mac 预览可键盘录入，微信 CSV 按单号去重',async t=>{
  const p=await fixture(t,old,'',{viewport:{width:1280,height:800}});
  await p.click('#addBtn');await p.keyboard.type('13.50');await p.keyboard.press('Enter');
  await stable(p);await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.equal(await p.evaluate(()=>db.transactions.at(-1).amount),13.5);
  const csv='交易时间,交易单号,交易对方,商品,收/支,金额,支付方式\n2026-05-01 11:50:00,99999999,食堂,午饭,支出,15.00,零钱';
  await p.click('[data-tab=me]');await p.click('[data-me-nav=wxBill]');
  await p.setInputFiles('#wxBillFile',{name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await p.click('#__confirmOk');
  await p.waitForFunction(()=>!writing&&db.transactions.length===4);
  const result=await p.evaluate(text=>{
    handleWxBillText(text,'again.csv');
    return [db.transactions.length,db.transactions.at(-1).categoryId,accountBalance('wx')];
  },csv);
  assert.deepEqual(result,[4,'food',135]);
  assert.match(await p.textContent('#toast'),/无需导入/);
});

test('快照保留 7 个备份日、旧窗口提交不得覆盖新账本',async t=>{
  const p=await fixture(t,old);
  const snapshots=await p.evaluate(async()=>{
    await BookStore.backup();
    const real=Date;
    const base=Date.now();
    try{
      for(let i=1;i<=8;i++){
        window.Date=class extends real {constructor(...args){super(...(args.length?args:[base+i*86400000]));}};
        await BookStore.backup();
      }
      return BookStore.snapshots().filter(x=>x.key.startsWith('backup:day:')).length;
    }finally{window.Date=real;}
  });
  assert.equal(snapshots,7);
  const second=await p.context().newPage();
  await second.goto(origin);
  await second.waitForSelector('#app[data-screen]');
  await p.evaluate(async()=>{db.accounts[0].init=1500;await save();});
  const stale=await second.evaluate(async()=>{db.accounts[0].init=2;return await save();});
  assert.equal(stale,false);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.equal(await p.evaluate(()=>db.accounts[0].init),1500);
});

test('断网照常记账，联网只检查一次，关闭自动检查后手动检查仍可用',async t=>{
  const p=await fixture(t,old,'',{},true);
  let calls=0;
  await p.route('https://api.github.com/**',async route=>{calls++;await route.fulfill({json:[]});});
  await p.context().setOffline(true);
  await p.waitForFunction(()=>!navigator.onLine);
  await p.evaluate(async()=>{localStorage.setItem('update.auto','on');await Updates.check();});
  await p.click('#addBtn');await keys(p,'16');await p.click('[data-k=save]');await stable(p);
  assert.equal(calls,0);
  await p.context().setOffline(false);
  await p.waitForFunction(()=>localStorage.getItem('update.day')===todayStr());
  await p.evaluate(async()=>{
    handlers.networkStatusChange();
    document.dispatchEvent(new Event('visibilitychange'));
    await Updates.check();
  });
  assert.equal(calls,1);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.evaluate(()=>Updates.check());
  assert.equal(calls,1);
  assert.deepEqual(await p.evaluate(()=>[db.transactions.length,totalAssets()]),[3,2079]);
  await p.evaluate(()=>{Updates.page();});
  await p.uncheck('#auto');
  await p.evaluate(async()=>{localStorage.removeItem('update.day');await Updates.check();});
  assert.equal(calls,1);
  await p.click('#checkNow');
  await p.waitForFunction(()=>localStorage.getItem('update.day')===todayStr());
  assert.equal(calls,2);
});

test('安卓返回键、安卓与 iOS 冷启动快捷记账、重开和分平台更新入口（模拟桥）',async t=>{
  for(const platform of ['android','ios']){
    const p=await fixture(t,old,'',{},platform);
    await p.evaluate(()=>sessionStorage.setItem('mock.action','entry'));
    await p.reload();await p.waitForSelector('.addtx-sheet');
    await keys(p,'9.90');
    if(platform==='android'){
      await p.evaluate(()=>handlers.backButton());
      assert.equal(await p.locator('.addtx-sheet').count(),0);
      await p.click('#addBtn');
      assert.equal(await p.textContent('#amountShow'),'9.90');
    }
    await p.click('[data-k=save]');await stable(p);
    await p.reload();await p.waitForSelector('#app[data-screen]');
    assert.equal(await p.locator('.addtx-sheet').count(),0);
    assert.deepEqual(await p.evaluate(()=>[totalAssets(),db.transactions.at(-1).amount]),[2085.1,9.9]);
    await p.click('[data-tab=stats]');
    assert.match(await p.textContent('.stat-cards'),/9\.90/);
    if(platform==='android'){
      await p.evaluate(()=>handlers.backButton());
      assert.equal(await p.evaluate(()=>activeTab),'home');
      await p.evaluate(()=>handlers.backButton());
      assert.equal(await p.evaluate(()=>window.exitRequested),true);
    }else{
      await p.evaluate(()=>Updates.page());
      assert.match(await p.textContent('#modalRoot'),/iOS 需通过原安装渠道更新/);
      assert.equal(await p.locator('#download').count(),0);
      await p.evaluate(()=>{closeModal();sessionStorage.setItem('mock.action','entry');window.onBookResume();});
      await p.waitForSelector('.addtx-sheet');
    }
  }
});


test('模拟更新插件跨页面激活，确认版本，启动失败退回后保留余额和未提交草稿',async t=>{
  const p=await fixture(t,old,'',{},true);
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const script=await readFile('01-web/js/updates.js','utf8');
  const native=await p.evaluate(()=>APP_VERSION);
  let active=0,next=2;
  await p.route('**/js/updates.js*',route=>route.fulfill({contentType:'text/javascript',
    body:script.replace('__MONEYBOOK_PUBLIC_KEY__',pub).replace('__MONEYBOOK_RESOURCE__',String(active))}));
  await p.route('**/js/platform.js*',async route=>{
    const platform=await readFile('01-web/js/platform.js','utf8');
    await route.fulfill({contentType:'text/javascript',body:`
      window.Capacitor.Plugins.Network.getStatus=async()=>({connected:true,connectionType:'wifi'});
      const session=sessionStorage;
      window.Capacitor.Plugins.CapacitorUpdater={
        notifyAppReady:async()=>{session.ready=String(Number(session.ready||0)+1);},
        getFailedUpdate:async()=>{const failure=JSON.parse(session.failure||'null');session.removeItem('failure');return failure;},
        download:async({version,checksum})=>{
          const bundle={id:'local-'+version,version,checksum,status:'pending'};
          session.pending=JSON.stringify(bundle);session.count=String(Number(session.count||0)+1);
          return bundle;
        },
        list:async()=>({bundles:[JSON.parse(session.pending)]}),
        set:async({id})=>{session.activate=id;}
      };\n`+platform});
  });
  await p.route('https://api.github.com/**',route=>{
    const data=Buffer.from(JSON.stringify({native,app:'com.kern.moneybook',schema:2,target:'android',type:'resources',
      build:next,url:'https://github.com/ppt0919/money-book/releases/download/web-'+next+'/web.zip',
      sha256:'f'.repeat(64),notes:'本地更新测试'}));
    const raw=data.toString('base64')+'.'+sign('sha256',data,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
    return route.fulfill({json:[{tag_name:'web-'+next,assets:[{name:'web.zip'}],body:'moneybook-'+native+':'+raw}]});
  });
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.click('#addBtn');await keys(p,'28+');await p.click('#entrySummary');await p.fill('#noteInput','测试中的午饭');await p.click('.modal-close');
  await p.evaluate(async()=>{
    localStorage.setItem('update.auto','on');localStorage.setItem('update.download','on');
    await Updates.check(true);
  });
  assert.equal(await p.evaluate(()=>sessionStorage.count),'1');
  await p.reload();await p.waitForFunction(()=>sessionStorage.activate==='local-web-2');
  active=2;
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.evaluate(async()=>{Updates.page();await Updates.check(true);});
  assert.match(await p.textContent('#modalRoot'),/资源版本 2/);
  assert.equal(await p.evaluate(()=>sessionStorage.count),'1');
  next=3;
  await p.evaluate(()=>Updates.check(true));
  await p.reload();await p.waitForFunction(()=>sessionStorage.activate==='local-web-3');
  // 模拟原生插件报告启动失败并已恢复 web-2，浏览器不运行原生超时器。
  await p.evaluate(()=>{sessionStorage.failure=JSON.stringify({bundle:{version:'web-3',status:'error'}});});
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.evaluate(async()=>{Updates.page();await Updates.check(true);});
  assert.match(await p.textContent('#modalRoot'),/已回退/);
  assert.deepEqual(await p.evaluate(()=>[sessionStorage.count,sessionStorage.ready,db.transactions.length,totalAssets()]),['2','3',2,2095]);
  await p.click('.modal-close');await p.click('#addBtn');
  assert.equal(await p.textContent('#amountShow'),'28+');
  assert.equal(await p.inputValue('#noteInput'),'测试中的午饭');
});

test('新版通用包显示大小，只在备份成功后打开固定仓库的直链',async t=>{
  const p=await fixture(t,old,'',{viewport:{width:320,height:568}},true);
  const tag=await p.evaluate(()=>'v'+APP_VERSION+'.1');
  const name='MoneyBook-'+tag+'-universal.apk';
  await p.route('https://api.github.com/**',r=>r.fulfill({json:[{tag_name:tag,body:'更新说明 <b>原文</b>',
    assets:[{name,size:5242880,browser_download_url:'https://example.com/other.apk'}]}]}));
  await p.evaluate(async()=>{Updates.page();await Updates.check(true);window.open=url=>window.opened=url;});
  assert.match(await p.innerText('.update-details'),/5.00 MB/);
  assert.equal(await p.innerText('.update-notes'),'更新说明 <b>原文</b>');
  assert.equal(await p.evaluate(()=>document.querySelector('.modal-sheet').scrollWidth<=innerWidth),true);
  await p.evaluate(()=>window.failWrite=true);
  await p.click('#installUpdate');
  await p.waitForFunction(()=>document.querySelector('.updates [role=status]').textContent.includes('本地备份失败'));
  assert.equal(await p.evaluate(()=>window.opened),undefined);
  await p.evaluate(()=>window.failWrite=false);
  await p.click('#installUpdate');
  await p.waitForFunction(()=>window.opened);
  assert.equal(await p.evaluate(()=>window.opened),'https://github.com/ppt0919/money-book/releases/download/'+tag+'/'+name);
  await p.click('#releasePage');
  await p.waitForFunction(()=>window.opened.includes('/tag/'));
});

test('小更新等待 Wi-Fi，按插件进度展示，离开后继续，失败可重试',async t=>{
  const p=await fixture(t,old,'',{},true);
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const script=await readFile('01-web/js/updates.js','utf8');
  const native=await p.evaluate(()=>APP_VERSION);
  const data=Buffer.from(JSON.stringify({native,app:'com.kern.moneybook',schema:2,target:'android',type:'resources',
    build:8,url:'https://github.com/ppt0919/money-book/releases/download/web-8/web.zip',sha256:'f'.repeat(64),notes:'更新测试'}));
  const raw=data.toString('base64')+'.'+sign('sha256',data,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  await p.route('**/js/updates.js*',route=>route.fulfill({contentType:'text/javascript',body:script.replace('__MONEYBOOK_PUBLIC_KEY__',pub)}));
  await p.route('**/js/platform.js*',async route=>route.fulfill({contentType:'text/javascript',body:`
    window.net='cellular';
    Capacitor.Plugins.Network.getStatus=async()=>({connected:true,connectionType:net});
    Capacitor.Plugins.CapacitorUpdater={
      notifyAppReady:async()=>{},
      addListener:(name,fn)=>{handlers[name]=fn;},
      download:({version,checksum})=>new Promise(resolve=>{
        handlers.download({percent:37,bundle:{version}});
        window.finish=success=>resolve({id:'test',checksum:success?checksum:'bad'});
      })
    };`+await readFile('01-web/js/platform.js','utf8')}));
  await p.route('https://api.github.com/**',route=>route.fulfill({json:[
    {tag_name:'web-8',assets:[{name:'web.zip',size:327680}],body:'moneybook-'+native+':'+raw}]}));
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.evaluate(async()=>{Updates.page();localStorage.setItem('update.auto','on');await Updates.check(true);});
  assert.match(await p.innerText('.updates'),/等待连接 Wi-Fi/);
  assert.equal(await p.isChecked('#download'),true);
  await p.evaluate(()=>{window.net='wifi';handlers.networkStatusChange();});
  await p.waitForSelector('#updateProgress[value="37"]');
  assert.match(await p.innerText('.update-details'),/320 KB/);
  await p.click('.update-details [data-close]');
  await p.click('#addBtn');await keys(p,'12');await p.click('[data-k=save]');await stable(p);
  await p.evaluate(()=>{handlers.download({percent:62});Updates.page();});
  assert.equal(await p.innerText('#updatePercent'),'62%');
  await p.evaluate(()=>finish(false));
  await p.waitForSelector('#installUpdate');
  assert.equal(await p.innerText('#installUpdate'),'重新下载');
  await p.click('#installUpdate');await p.waitForSelector('#updateProgress');
  await p.evaluate(()=>finish(true));
  await p.waitForFunction(()=>localStorage.getItem('update.pending'));
  assert.match(await p.innerText('.updates'),/已验证资源 8/);
  assert.equal(await p.evaluate(()=>db.transactions.length),3);
});
