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

test('原版首页、计划和记账页在窄屏、深色及桌面无横向溢出，保留小鳄有余名称',async t=>{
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
    await p.evaluate(()=>{keypadExpr='123456789012.55';displayAmount();});
    await inspect('long',width);
    await p.evaluate(()=>{document.querySelector('#discard').click();});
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
  await all('#view');
  await p.click('[data-tab=home]');await p.click('[data-flow=a]');
  assert.match(await p.textContent('.balance-summary'),/355\.00/);
  await all('.modal-sheet');
  await p.click('#accountRows [data-tx=t0]');
  assert.match(await p.textContent('#modalRoot'),/改过的午饭/);
});
