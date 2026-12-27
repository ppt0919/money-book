import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './browser.mjs';

async function scenario(p) {
  await p.evaluate(async()=>{
    const ledgerId=db.currentLedger,date=todayStr(),startDate=shiftDate(date,-4);
    db.ledgers[0].name='日常账本';
    db.accounts=[{id:'card',name:'生活费卡',type:'bank',init:0,ledgerId},{id:'bank',name:'存款账户',type:'bank',init:0,ledgerId}];
    db.transactions=[
      {id:'allowance',type:'income',accountId:'card',categoryId:'other_i',amount:2000,ledgerId,note:'生活费到账',date:startDate},
      {id:'shop',type:'expense',accountId:'card',categoryId:'shopping',amount:29.90,ledgerId,note:'日用品',date:shiftDate(date,-1)},
      {id:'lunch',type:'expense',accountId:'card',channel:'wechat',categoryId:'food',amount:13.50,ledgerId,note:'午饭',date}];
    db.transfers=[{id:'deposit',fromId:'card',toId:'bank',amount:300,date:startDate,kind:'saving',ledgerId}];
    db.allowancePeriods=[{id:'period',incomeId:'allowance',amount:2000,reserve:300,startDate,endDate:shiftDate(date,25),
      categoryBudgets:[{categoryId:'food',amount:900}],ledgerId}];
    db.savingsGoals=[{id:'goal',name:'应急存款',saved:300,target:3000,ledgerId,
      history:[{id:'g',type:'add',amount:300,date:startDate,transferId:'deposit'}]}];
    await save();render();
  });
}

test('紧凑首页、计划和记账页在窄屏、深色及桌面无横向溢出，保留小鳄有余名称',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce',isMobile:true,hasTouch:true});
  await scenario(p);
  const inspect=async(name,width)=>{
    const summary=await p.evaluate(()=>{
      const sheet=document.querySelector('.modal-sheet')||document.querySelector('#view');
      const save=document.querySelector('[data-k=save]')?.getBoundingClientRect();
      return [document.documentElement.scrollWidth, sheet.scrollWidth-sheet.clientWidth,
        !save || (save.bottom<=innerHeight+1 && save.top>=0),
        document.querySelectorAll('img[src*=croc],.mb-sticker,.mb-pet').length];
    });
    if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+name+'-'+width+'.png'});
    assert.deepEqual(summary,[width,0,true,0],name+' '+width);
  };
  for(const [width,height] of [[390,844],[360,740],[320,568],[430,932],[1280,800]]){
    await p.setViewportSize({width,height});
    await p.evaluate(width=>{setThemePref(width===320?'dark':'light');closeModal();switchTab('home');},width);
    assert.equal(await p.title(),'小鳄有余');
    await inspect('home',width);
    await p.evaluate(()=>switchTab('plan'));
    await inspect('plan',width);
    await p.evaluate(()=>openAllowanceForm());
    await inspect('allowance',width);
    await p.evaluate(()=>{closeModal();switchTab('stats');});
    await inspect('stats',width);
    await p.evaluate(()=>{switchTab('home');openAddTx();});
    await inspect('entry',width);
    await p.click('#entrySummary');
    await inspect('options',width);
    await p.click('#collapseEntry');
    await p.evaluate(()=>{keypadExpr='123456789012.55';displayAmount();});
    await inspect('long',width);
    await p.click('#draftActions');await p.click('#discard');
  }
});


test('同日 145 笔分段加载，日小计、分类和账户全额统计，末笔可查看和修改',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce'});
  await p.evaluate(async()=>{
    const ledgerId=db.currentLedger;
    db.accounts.push({id:'a',name:'银行卡',ledgerId,init:500});
    db.transactions=Array.from({length:145},(_,i)=>({ledgerId,id:'t'+i,type:'expense',categoryId:'food',
      amount:1,accountId:'a',date:todayStr(),createdAt:i,note:'午饭'+i}));
    await save();render();
  });
  const all=async(selector)=>{
    const scroll=()=>p.evaluate(selector=>{
      const el=document.querySelector(selector);el.scrollTop=el.scrollHeight;
    },selector);
    await scroll();
    await p.waitForFunction(selector=>document.querySelectorAll(selector+' [data-tx]').length===120,selector);
    await scroll();
    await p.waitForFunction(selector=>document.querySelectorAll(selector+' [data-tx]').length===145,selector);
    assert.equal(await p.locator(selector+' .more-rows').count(),0);
  };
  assert.equal(await p.locator('.rec-item').count(),60);
  assert.match(await p.textContent('.rec-group-date'),/145\.00/);
  assert.equal(await p.evaluate(()=>totalAssets()),355);
  await all('#view');
  assert.equal(await p.locator('.rec-group-date').count(),1);
  await p.click('[data-tx=t0]');await p.click('#editTxBtn');
  await p.fill('#noteInput','改过的午饭');
  await p.click('[data-k=save]');
  await p.waitForFunction(()=>!writing && !isEntering());
  assert.match(await p.textContent('[data-tx=t0]'),/改过的午饭/);
  await p.click('[data-tab=stats]');await p.click('[data-stat-cat=food]');
  assert.match(await p.textContent('.stat-cards'),/145\.00/);
  await all('.modal-sheet');
  await p.click('.stat-detail [data-close]');
  await p.click('[data-tab=home]');await p.click('#homeAccounts');await p.click('[data-flow=a]');
  assert.match(await p.textContent('.balance-summary'),/355\.00/);
  await all('.modal-sheet');
  await p.click('#accountRows [data-tx=t0]');
  assert.match(await p.textContent('#modalRoot'),/改过的午饭/);
});

test('首页按实际周期汇总，单行账单与账户折叠，快速记一笔后同步余额',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce',isMobile:true,hasTouch:true,
    deviceScaleFactor:2,viewport:{width:390,height:844}});
  await scenario(p);
  await p.evaluate(async()=>{
    const rows=[
      [0,'food','饮料',3],[0,'food','早餐',7.5],
      [-1,'food','晚餐',15],[-1,'shopping','洗衣液',18.9],[-1,'food','午餐',13],[-1,'other_e','打印费',3.5],
      [-2,'food','晚餐',12],[-2,'food','早餐',7.5],[-3,'food','早餐',8]
    ];
    db.transactions=[db.transactions[0],...rows.map(([day,categoryId,note,amount],i)=>({
      id:'tx'+i,ledgerId:db.currentLedger,accountId:'card',date:shiftDate(todayStr(),day),
      type:'expense',channel:'wechat',createdAt:100-i,categoryId,note,amount
    }))];
    setLedgerPref('channel.expense','wechat');
    await save();render();
  });
  const shot=async name=>{
    if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/'+name+'.png'});
  };
  assert.equal(await p.textContent('.summary-label'),'今天还能花');
  assert.match(await p.textContent('.summary-balance'),/51\.89/);
  assert.match(await p.textContent('.summary-row'),/本期余额¥1,611\.60.*剩余天数26 天/s);
  assert.equal(await p.textContent('.section-sub'),'本期 10 笔');
  assert.equal(await p.getAttribute('#homeAccounts','aria-expanded'),'false');
  assert.equal(await p.isVisible('#homeAccountList'),false);
  assert.match(await p.textContent('#homeAccounts'),/1,911\.60/);
  assert.equal(await p.locator('.rec-item .category-badge svg').count(),10);
  assert.ok(await p.evaluate(()=>{
    const bottom=document.querySelector('.tabbar').getBoundingClientRect().top;
    return [...document.querySelectorAll('.rec-item')].filter(r=>r.getBoundingClientRect().bottom<=bottom).length>=7;
  }));
  await shot('home');
  await p.click('#homeAccounts');
  assert.equal(await p.getAttribute('#homeAccounts','aria-expanded'),'true');
  assert.match(await p.innerText('[data-flow=card]'),/1,611\.60/);
  await shot('accounts');
  await p.click('#homeAccounts');
  await p.click('#addBtn');
  const keyboard=p.locator('#keypad');
  assert.equal(await p.isVisible('#entryOptions'),false);
  assert.match(await p.innerText('#entrySummary'),/支出.*餐饮.*生活费卡.*微信/s);
  assert.ok((await p.locator('.addtx-sheet').boundingBox()).height<400);
  await p.click('[data-k="1"]');await p.click('[data-k="2"]');
  await shot('quick');
  const pos=await keyboard.boundingBox();
  await p.click('#entrySummary');
  await shot('details');
  assert.deepEqual(await keyboard.boundingBox(),pos);
  await p.click('#collapseEntry');
  await p.click('[data-k=save]');
  await p.waitForFunction(()=>!writing&&!isEntering());
  assert.match(await p.textContent('.summary-balance'),/39\.89/);
  assert.match(await p.textContent('#homeAccounts'),/1,899\.60/);
  assert.equal(await p.textContent('.section-sub'),'本期 11 笔');
  assert.equal(await p.isVisible('#homeAccountList'),false);
});

test('展开改账户和渠道、补记日期与备注，恢复后按摘要只保存一次',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce',viewport:{width:320,height:568},isMobile:true,hasTouch:true});
  await scenario(p);
  const date=await p.evaluate(()=>shiftDate(todayStr(),-1));
  await p.click('#addBtn');
  await p.click('#entrySummary');
  await p.click('[data-cat=shopping]');
  await p.click('[data-acct=bank]');
  await p.click('[data-channel=alipay]');
  assert.equal(await p.getAttribute('[data-channel=alipay]','aria-pressed'),'true');
  await p.selectOption('#channelPick','campus');
  await p.fill('#dateInput',date);
  await p.fill('#noteInput','生活用品');
  await p.click('#collapseEntry');
  await p.click('[data-k="6"]');await p.click('[data-k="8"]');
  await p.click('.addtx-sheet .modal-close');
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.click('#addBtn');
  assert.equal(await p.textContent('#draftHint'),'已恢复草稿');
  assert.match(await p.innerText('#entrySummary'),/购物.*存款账户.*校园卡/s);
  assert.ok((await p.innerText('#entrySummary')).includes(date));
  assert.equal(await p.textContent('#amountShow'),'68');
  await p.click('#entrySummary');
  assert.equal(await p.inputValue('#noteInput'),'生活用品');
  assert.equal(await p.inputValue('#dateInput'),date);
  assert.equal(await p.getAttribute('[data-acct=bank]','aria-pressed'),'true');
  await p.click('#collapseEntry');
  await p.click('[data-k=save]');await p.waitForFunction(()=>!writing&&!isEntering());
  assert.deepEqual(await p.evaluate(()=>{
    const last=db.transactions.at(-1);
    return [db.transactions.length,last.date,last.note,last.channel,last.categoryId,last.amount,accountBalance('bank')];
  }),[4,date,'生活用品','campus','shopping',68,232]);
  await p.click('#addBtn');
  assert.match(await p.innerText('#entrySummary'),/购物.*存款账户.*校园卡/s);
  assert.equal(await p.inputValue('#dateInput'),await p.evaluate(()=>todayStr()));
  assert.equal(await p.inputValue('#noteInput'),'');
  await p.click('#entrySummary');
  await p.click('[data-type=income]');
  await p.click('[data-cat=gift_in]');
  await p.click('[data-acct=card]');
  await p.click('[data-channel=wechat]');
  await p.click('#collapseEntry');
  assert.match(await p.innerText('#entrySummary'),/收入.*红包.*生活费卡.*微信/s);
  await p.click('[data-k="9"]');await p.click('[data-k=save]');
  await p.waitForFunction(()=>!writing&&!isEntering());
  assert.equal(await p.evaluate(()=>db.transactions.at(-1).type),'income');
});

test('长金额与长账户名在窄屏上可核对，展开键盘仍可保存',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce',viewport:{width:320,height:568},isMobile:true,hasTouch:true});
  await scenario(p);
  await p.evaluate(()=>{
    setThemePref('dark');
    db.accounts[0].name='用来日常消费的一张非常长的银行卡名称';
    render();openAddTx();
  });
  for(const amount of ['12','1234','12345','12345678','123456789012.55','125+13.51+2000+80.97+90+15.55']){
    const sizes=await p.evaluate(amount=>{
      keypadExpr=amount;displayAmount();
      const n=document.getElementById('amountShow');
      const sheet=document.querySelector('.addtx-sheet');
      return [n.scrollWidth-n.clientWidth,sheet.scrollWidth-sheet.clientWidth,
        n.getBoundingClientRect().right<=sheet.querySelector('.modal-close').getBoundingClientRect().left ||
        n.getBoundingClientRect().top>=sheet.querySelector('.modal-close').getBoundingClientRect().bottom];
    },amount);
    assert.deepEqual(sizes,[0,0,true],amount);
  }
  assert.ok((await p.innerText('#entrySummary')).includes('非常长的银行卡名称'));
  await p.click('#entrySummary');
  await p.click('[data-k=clear]');
  await p.click('[data-k="9"]');
  assert.ok(await p.evaluate(()=>document.querySelector('[data-k=save]').getBoundingClientRect().bottom<=innerHeight));
  await p.click('[data-k=save]');await p.waitForFunction(()=>!writing&&!isEntering());
  assert.equal(await p.evaluate(()=>db.transactions.at(-1).amount),9);
});

test('连记时草稿菜单与撤销可同时使用，撤销后继续保存当前输入',async t=>{
  const p=await fixture(t,null,'',{reducedMotion:'reduce',isMobile:true,hasTouch:true,viewport:{width:320,height:568}});
  await p.click('#addBtn');
  for(const d of ['3','4']){
    await p.click('[data-k="'+d+'"]');
    await p.click('#draftActions');
    await p.click('[data-k=again]');
    await p.waitForFunction(()=>!writing && keypadExpr==='');
    assert.ok(await p.isVisible('#draftActions'));
    assert.ok(await p.isVisible('#undoTx'));
  }
  await p.click('[data-k="8"]');
  await p.click('#entrySummary');
  await p.click('[data-cat=shopping]');
  await p.fill('#noteInput','本子');
  await p.click('#undoTx');
  await p.waitForFunction(()=>!writing && db.transactions.length===1);
  assert.equal(await p.textContent('#amountShow'),'8');
  assert.equal(await p.inputValue('#noteInput'),'本子');
  assert.equal(await p.getAttribute('[data-cat=shopping]','aria-pressed'),'true');
  await p.click('[data-k=save]');
  await p.waitForFunction(()=>!writing&&!isEntering());
  assert.deepEqual(await p.evaluate(()=>db.transactions.map(t=>[t.amount,t.note])),[[3,''],[8,'本子']]);
});

test('安卓状态栏与各页同色，原子岛、手势条和键盘只避让一次',async t=>{
  const p=await fixture(t,null,'',{isMobile:true,hasTouch:true,deviceScaleFactor:3.5,
    viewport:{width:360,height:800},reducedMotion:'reduce'},'android',[135,70]);
  const top=135/3.5;
  const near=(a,b)=>assert.ok(Math.abs(a-b)<0.1,`${a} != ${b}`);
  for(const theme of ['light','dark']){
    await p.evaluate(theme=>setThemePref(theme),theme);
    for(const screen of ['home','stats','plan','me']){
      const result=await p.evaluate(async screen=>{
        await switchTab(screen);
        const dash=['stats','me'].includes(screen);
        const head=document.querySelector(dash?'.dash header':'.topbar');
        const title=head.firstElementChild.getBoundingClientRect();
        const bg=el=>getComputedStyle(el).backgroundColor;
        const nav=document.querySelector('.tabbar');
        const view=document.querySelector('#view');
        view.scrollTop=view.scrollHeight;
        return {theme:window.barTheme,bar:bg(document.elementFromPoint(10,5)),header:bg(head),
          title:title.top,head:head.getBoundingClientRect().top,
          bottom:parseFloat(getComputedStyle(nav).paddingBottom),height:nav.getBoundingClientRect().height};
      },screen);
      const color=theme==='dark'?'rgb(22, 24, 29)':['stats','me'].includes(screen)?'rgb(244, 247, 246)':'rgb(255, 255, 255)';
      assert.equal(result.theme,theme);
      assert.equal(result.bar,color,screen);
      assert.equal(result.header,color,screen);
      assert.ok(result.title>=top && result.title<top+20,screen);
      near(result.head,['stats','me'].includes(screen)?top:0);
      near(result.bottom,26);
      near(result.height,85);
    }
  }
  await p.click('#addBtn');
  await p.waitForSelector('.addtx-sheet');
  const save=await p.locator('[data-k=save]').boundingBox();
  assert.ok(save.y+save.height<=780);
  await p.evaluate(()=>{closeModal();onBookInsets(168,0);openModal('<input class="input">','modal-sheet-full');});
  await p.setViewportSize({width:360,height:435});
  await p.waitForFunction(()=>parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-h'))===435);
  const sheet=await p.locator('.modal-sheet').boundingBox();
  near(sheet.y,48);
  near(sheet.y+sheet.height,435);
  await p.evaluate(()=>{closeModal();onBookInsets(135,70);onBookInsets(135,70);});
  near((await p.locator('.tabbar').boundingBox()).height,85);
  await p.reload();
  await p.waitForSelector('#app[data-screen]');
  assert.equal(await p.evaluate(()=>window.barTheme),'dark');
  near((await p.locator('.tabbar').boundingBox()).height,85);
});

test('轻柔动效不阻塞快速切页、开合、记账与撤销，真实金额立即更新',async t=>{
  const p=await fixture(t,null,'',{viewport:{width:360,height:800},reducedMotion:'no-preference'});
  await scenario(p);
  const click=s=>p.evaluate(s=>document.querySelector(s).click(),s);
  const initial=await p.textContent('.summary-balance span');
  const count=await p.locator('.rec-item').count();
  assert.equal(await p.evaluate(()=>{
    for(const name of ['stats','home','plan','me','home'])switchTab(name);
    return document.body.scrollWidth===innerWidth && document.querySelector('#view').getAnimations().length===1;
  }),true);
  for(let i=0;i<3;i++)await click('#homeAccounts');
  await p.waitForFunction(()=>document.querySelector('#homeAccountList').getAnimations().length===0);
  assert.equal(await p.getAttribute('#homeAccounts','aria-expanded'),'true');
  assert.ok(await p.isVisible('#homeAccountList'));
  await click('#homeAccounts');
  await p.waitForSelector('#homeAccountList',{state:'hidden'});
  await p.evaluate(()=>{
    openAddTx();
    document.querySelector('[data-k="1"]').click();
    closeModal();
    openAddTx();
    document.querySelector('[data-k="2"]').click();
  });
  assert.equal(await p.textContent('#amountShow'),'12');
  assert.equal(await p.locator('.addtx-sheet').count(),1);
  const saved=await p.evaluate(async()=>{
    await saveTx('close');
    const balance=document.querySelector('.summary-balance span');
    return [balance.textContent, balance.hasAttribute('data-counter'),isEntering(),!!document.querySelector('#toast .save-check')];
  });
  assert.equal(Number(saved[0]),Number(initial)-12);
  assert.deepEqual(saved.slice(1),[true,false,true]);
  assert.equal(await p.locator('.rec-item').count(),count+1);
  await click('#undoTx');
  await p.waitForFunction(()=>!writing&&!document.querySelector('[data-counter]'));
  assert.equal(await p.textContent('.summary-balance span'),initial);
  assert.equal(await p.locator('.rec-item').count(),count);
  // Let the previous save/undo feedback finish before counting new reduced-motion effects.
  await p.waitForFunction(()=>document.getAnimations().length===0);
  await p.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await p.evaluate(async()=>{
    await switchTab('stats');
    const chart=document.querySelector('[data-chart=bars]');
    if(chart)chart.click();
    await switchTab('home');
    openAddTx({amount:'8'});
    const effects=document.getAnimations().length;
    await saveTx('close');
    return [effects,!!document.querySelector('[data-counter]'),isEntering(),!!document.querySelector('#undoTx')];
  }),[0,false,false,true]);
});
