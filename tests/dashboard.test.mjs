import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,tab,old,ledgerId} from './browser.mjs';

async function dashboard(t){
  const seed=structuredClone(old);
  seed.transactions=[];
  function add(id,date,amount,categoryId='food',channel='wechat',accountId='cash',type='expense'){
    seed.transactions.push({id,date,amount,categoryId,ledgerId,channel,accountId,type,note:id});
  }
  add('11月午饭','2026-11-05',94);
  add('11月末','2026-11-28',13);
  add('午餐','2026-12-02',20);
  add('晚餐','2026-12-02',10,'food','alipay');
  add('耳机','2026-12-12',50,'shopping');
  add('公交','2026-12-24',6.8,'transport','wechat','wx');
  add('生活费','2026-12-01',2000,'other_i','','cash','income');
  seed.transactions.push({...seed.transactions[2],id:'另一本',ledgerId:'second'});
  seed.transfers[0].date='2026-12-12';
  seed.allowancePeriods=[
    {id:'p1',ledgerId,startDate:'2026-11-01',endDate:'2026-11-30',amount:1900},
    {id:'p2',ledgerId,startDate:'2026-12-01',endDate:'2026-12-31',amount:2000,incomeId:'生活费'}
  ];
  const p=await fixture(t,seed,'',{viewport:{width:390,height:844},timezoneId:'Asia/Shanghai',reducedMotion:'reduce',isMobile:true,hasTouch:true});
  await p.clock.setFixedTime(new Date('2026-12-25T10:00:00+08:00'));
  await tab(p,'stats');
  return p;
}

test('统计卡片用真实流水，渠道与账户各自汇总，图表、排行和明细按账本隔离',async t=>{
  const p=await dashboard(t);
  assert.match(await p.innerText('.stat-cards'),/86\.80/);
  assert.match(await p.innerText('.comp'),/7\.20/);
  assert.equal(await p.locator('.slice').count(),3);
  assert.match(await p.innerText('[data-stat-cat=other_e]'),/6\.80/);
  assert.match(await p.innerText('.insight'),/耳机/);
  assert.match(await p.innerText('[data-panel=pay] .bars'),/76\.80/);
  await p.click('[data-chart=account]');
  assert.match(await p.innerText('[data-panel=pay] .bars'),/80\.00/);
  await p.click('[data-panel=pay] .bars button');
  assert.equal(await p.locator('.stat-detail [data-tx]').count(),3);
  await p.click('[data-close]');
  await p.click('[data-chart=count]');
  assert.match(await p.innerText('.rank button:first-child'),/餐饮\s*2 笔/);
  await p.click('[data-chart=category]');
  assert.match(await p.innerText('.rank button:first-child'),/购物\s*¥50/);
  await p.click('[data-chart=column]');
  await p.click('.plot [aria-label*="12月12日"]');
  assert.match(await p.innerText('.stat-detail'),/耳机/);
  await p.click('[data-close]');
  await p.click('[data-chart=calendar]');
  await p.click('.daygrid [aria-label^="2026-12-02"]');
  assert.equal(await p.locator('.stat-detail [data-tx]').count(),2);
  await p.click('[data-close]');
  await p.click('[data-chart=bars]');
  await p.locator('[data-stat-cat=food]').click({delay:570});
  assert.match(await p.textContent('#toast'),/30\.00/);
  assert.equal(await p.locator('.stat-detail').count(),0);
  await p.click('header [data-manage]');
  await p.click('[data-toggle=pay]');await p.click('#finishCards');
  await p.reload();await tab(p,'stats');
  assert.equal(await p.locator('[data-panel=pay]').count(),0);
  assert.equal(await p.locator('.daygrid').count(),1);
  assert.equal(await p.getAttribute('[data-chart=bars]','aria-pressed'),'true');
  await p.click('[data-mode=income]');
  assert.match(await p.innerText('.stat-cards'),/2,000\.00/);
  await p.click('[data-mode=asset]');await p.click('#addAssetBtn');
  await p.click('[data-close]');await p.click('[data-mode=expense]');
  await p.evaluate(()=>{db.currentLedger='second';render()});
  assert.equal(await p.locator('.slice').count(),1);
  assert.equal(await p.locator('[data-panel=pay]').count(),1);
  assert.match(await p.innerText('.stat-cards'),/20\.00/);
});

test('选择周月年、生活费周期、自定义日期和历史月份；处理空白月份和短月对比',async t=>{
  const p=await dashboard(t);
  async function select(range){
    await p.click('.filter');await p.click('[data-range='+range+']');
  }
  const amount=()=>p.innerText('.stat-cards .big');
  await p.click('[data-shift=prev]');assert.equal(await amount(),'¥107.00');
  await p.click('[data-shift=prev]');assert.equal(await amount(),'¥0.00');
  await p.click('[data-shift=next]');assert.equal(await amount(),'¥107.00');
  await select('week');await p.click('#applyRange');assert.equal(await amount(),'¥6.80');
  await select('year');await p.click('#applyRange');assert.equal(await amount(),'¥193.80');
  await p.click('[data-chart=calendar]');await p.click('[data-month="-1"]');
  assert.match(await p.innerText('.calendar-pager'),/11月/);
  await select('period');await p.click('#applyRange');
  assert.equal(await amount(),'¥86.80');assert.match(await p.innerText('.comp'),/上期同期\s*↘\s*¥7.20/);
  await p.click('[data-shift=prev]');assert.equal(await amount(),'¥107.00');
  await select('custom');await p.fill('#statStart','2026-12-12');await p.fill('#statEnd','2026-12-02');
  await p.click('#applyRange');assert.match(await p.textContent('#toast'),/开始日期/);
  await p.fill('#statEnd','2026-12-12');await p.click('#applyRange');assert.equal(await amount(),'¥50.00');
  await select('history');await p.fill('#statMonth','2026-11');await p.click('#applyRange');
  assert.equal(await amount(),'¥107.00');
  assert.deepEqual(await p.evaluate(()=>[
    StatData.range({kind:'month'},'2024-03-30',[]).prevEnd,
    StatData.range({kind:'year'},'2024-02-29',[]).prevEnd,
    StatData.range({kind:'week'},'2026-01-01',[]).start
  ]),['2024-02-29','2023-02-28','2025-12-29']);
});

test('个人卡片与账户按账本统计，昵称及隐私偏好可保存，五个常用入口可打开',async t=>{
  const p=await dashboard(t);
  await tab(p,'me');
  assert.match(await p.innerText('.identity'),/记账 6 天.*累计 7 笔/);
  assert.match(await p.innerText('.bank'),/3,906\.20/);
  assert.match(await p.innerText('.sumrow'),/1,913\.20/);
  await p.click('#maskAssets');await p.click('#editNickname');
  await p.fill('#profileName','<测试>');await p.click('#saveProfile');
  await p.reload();await tab(p,'me');
  assert.equal(await p.innerText('.identity h2'),'<测试>');
  assert.doesNotMatch(await p.innerText('.bank'),/¥/);
  await p.click('#maskAssets');
  for(const nav of ['accounts','ledgers','backup','wxBill','updates']){
    await p.click('.menu [data-me-nav='+nav+']');
    await p.waitForSelector('.modal-sheet');
    if(nav==='updates')assert.equal(await p.locator('#checkNow').count(),1);
    await p.evaluate(()=>closeModal());
  }
  await p.click('[data-me-nav=ledgers]');await p.click('[data-ledger=second]');
  await p.waitForFunction(()=>document.querySelector('.identity h2')?.textContent==='小余');
  assert.match(await p.innerText('.identity'),/1 天.*1 笔/);
  assert.match(await p.innerText('.bank'),/20\.00/);
});


test('窄屏和深色模式可读，长金额、长备注和六种收入分类均可查看',async t=>{
  const p=await dashboard(t);
  await p.evaluate(()=>{
    const ledgerId=db.currentLedger;
    db.transactions.push(...CATEGORIES.income.map((cat,i)=>({
      ledgerId,id:'large'+i,type:'income',categoryId:cat.id,amount:12345678901.23+i,
      note:'<b>备注</b>',date:'2026-12-11',accountId:'cash'
    })));
    setLedgerPref('nickname','小余的长期储蓄目标进行中');
    db.accounts[0].name='超长的测试银行卡名称'.repeat(8);
    setThemePref('dark');render();
  });
  await p.click('[data-mode=income]');
  assert.equal(await p.locator('.legend button').count(),6);
  assert.equal(await p.locator('.insight b,.rank .detail-text b b').count(),0);
  await p.click('[data-chart=account]');
  async function fits(){
    assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll(
      '#view,.panel:not(.mint),.headline,.bank .big,.sumrow,.identity,.menu,.legend button,.dategrid,.range-fields,.daygrid,.dash-modal'
    )].filter(el=>el.scrollWidth-el.clientWidth>1).map(el=>el.className)),[]);
  }
  for(const [width,height] of [[320,568],[360,740],[390,844],[430,932],[1280,800]]){
    await p.setViewportSize({width,height});
    await fits();
    await p.click('[data-chart=calendar]');await fits();
    await p.click('.filter');await p.click('[data-range=custom]');await fits();await p.click('[data-close]');
    await tab(p,'me');await fits();await tab(p,'stats');
  }
});

test('跨年自定义范围按月汇总，按天、按月和长跨度金额一致',async t=>{
  const p=await dashboard(t);
  const result=await p.evaluate(()=>{
    const rows=ledgerTx(db.currentLedger);
    return ['2026-12-02','2025-12-01','2010-02-01'].map(start=>{
      const period=StatData.range({kind:'custom',start,end:'2026-12-25'},todayStr(),[]);
      const report=StatData.report('expense',period,rows);
      const buckets=StatData.trend(report);
      return [report.sum,StatData.total(buckets.flatMap(g=>g.rows)),buckets.length];
    });
  });
  assert.deepEqual(result,[[86.8,86.8,24],[193.8,193.8,13],[193.8,193.8,12]]);
});
