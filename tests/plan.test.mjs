import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,ledgerId,old,keys,stable,tab,modalClosed,failNextWrite} from './browser.mjs';

async function newPeriod(p,amount='2000',reserve='300'){
  await tab(p,'plan');
  await p.click('#addAllowanceBtn');
  await p.fill('#allowAmt',amount);
  await p.fill('#allowReserve',reserve);
  await p.selectOption('#allowAccount','cash');
}
async function savePeriod(p){
  await p.click('#saveAllow');
  await modalClosed(p);
}
async function balances(p){
  return p.evaluate(()=>[accountBalance('cash'),accountBalance('wx'),totalAssets(),
    db.transactions.length,db.transfers.length,db.savingsGoals[0]?.saved??null]);
}

test('新建周期原子记入一次收入，编辑与撤销同步，删除周期保留流水',async t=>{
  const p=await fixture(t,old);
  await newPeriod(p);
  assert.match(await p.textContent('#allowPreview'),/1,700\.00/);
  await p.click('#modalRoot [data-close]');
  assert.equal(await p.evaluate(()=>db.allowancePeriods.length),0);
  await newPeriod(p);
  await failNextWrite(p);
  await p.click('#saveAllow');
  await p.waitForFunction(()=>!writing);
  assert.equal(await p.inputValue('#allowAmt'),'2000');
  assert.deepEqual(await p.evaluate(()=>[db.allowancePeriods.length,db.transactions.length,totalAssets()]),[0,2,2095]);
  await savePeriod(p);
  assert.deepEqual(await p.evaluate(()=>{
    const period=currentAllowance(),s=allowanceStats(period);
    return [period.incomeId===db.transactions.at(-1).id,s.extraIncome,s.remain,s.netSaved,accountBalance('cash'),totalAssets()];
  }),[true,0,1700,0,3945,4095]);
  await p.click('#editAllowanceBtn');
  await p.fill('#allowReserve','400');
  await savePeriod(p);
  assert.deepEqual(await p.evaluate(()=>[db.transactions.length,allowanceStats(currentAllowance()).remain]),[3,1600]);
  await p.click('.plan-linked');
  await p.click('#editTxBtn');
  await p.click('[data-k=clear]');await keys(p,'100');await p.click('[data-k=save]');
  assert.match(await p.textContent('#toast'),/低于本期预留/);
  await p.click('[data-k=clear]');await keys(p,'1800');await p.click('[data-k=save]');await stable(p);
  const check=()=>p.evaluate(()=>[currentAllowance().amount,allowanceStats(currentAllowance()).remain,totalAssets()]);
  assert.deepEqual(await check(),[1800,1400,3895]);
  await p.click('#undoTx');await stable(p);
  assert.deepEqual(await check(),[2000,1600,4095]);
  await p.click('#editAllowanceBtn');await p.click('#delAllow');await p.click('#__confirmOk');await modalClosed(p);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.deepEqual(await p.evaluate(()=>[db.allowancePeriods.length,db.transactions.length,totalAssets()]),[0,3,4095]);
});

test('只关联本账本已有收入，另笔兼职收入照算，老周期不补账，提前到账确认后才截短',async t=>{
  const seed=structuredClone(old);
  seed.allowancePeriods=[{id:'p',ledgerId,startDate:'2025-04-01',endDate:'2025-04-30',amount:2000}];
  seed.transactions.push({id:'received',ledgerId,date:'2025-04-26',amount:2000,type:'income',categoryId:'other_i',accountId:'cash',note:'生活费'},
    {id:'extra',ledgerId,date:'2025-04-29',amount:160,type:'income',categoryId:'parttime',accountId:'wx'});
  const p=await fixture(t,seed);
  await tab(p,'plan');await p.click('#editAllowanceBtn');
  assert.equal(await p.inputValue('#allowSource'),'budget');
  await savePeriod(p);
  assert.deepEqual(await p.evaluate(()=>[db.transactions.length,currentAllowance().incomeId??null]),[4,null]);
  await p.click('#allowPick');await p.click('#pickNewPeriod');
  await p.selectOption('#allowSource','existing');
  assert.equal(await p.locator('#allowExisting option[value="t2"]').count(),0);
  await p.selectOption('#allowExisting','received');
  await p.fill('#allowReserve','300');
  assert.equal(await p.inputValue('#allowStart'),'2025-04-26');
  assert.equal(await p.inputValue('#allowEnd'),'2025-05-25');
  assert.match(await p.textContent('#allowOverlap'),/2025-04-25/);
  await p.click('#saveAllow');
  assert.equal(await p.evaluate(()=>db.allowancePeriods[0].endDate),'2025-04-30');
  await p.check('#allowShorten');
  await savePeriod(p);
  assert.deepEqual(await p.evaluate(()=>{
    const period=allowanceViewPeriod(),s=allowanceStats(period);
    return [db.allowancePeriods[0].endDate,period.incomeId,s.totalDays,s.extraIncome,s.remain,db.transactions.length];
  }),['2025-04-25','received',30,160,1860,4]);
  await p.click('#allowPrev');
  assert.equal(await p.evaluate(()=>allowanceViewPeriod().id),'p');
  await p.click('#allowNext');await p.click('#allowPick');await p.click('#pickNewPeriod');
  assert.equal(await p.locator('#allowExisting option[value="received"]').count(),0);
  await p.click('#modalRoot [data-close]');await p.click('.plan-linked');
  await p.click('#delTxBtn');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await p.evaluate(()=>[db.transactions.length,allowanceViewPeriod().incomeId??null,allowanceViewPeriod().amount]),[3,null,2000]);
});

test('首个到账账户和周期一起创建，取消无残留，跨月按本地日期计算',async t=>{
  const p=await fixture(t,undefined,'',{timezoneId:'Asia/Shanghai'});
  await tab(p,'plan');await p.click('#addAllowanceBtn');
  await p.fill('#allowNewAccount','生活卡');
  await p.fill('#allowAmt','2000');await p.fill('#allowReserve','300');
  await p.fill('#allowStart','2024-01-31');
  await p.click('[data-preset=month]');
  assert.equal(await p.inputValue('#allowEnd'),'2024-02-29');
  await savePeriod(p);
  assert.deepEqual(await p.evaluate(()=>[db.accounts.length,totalAssets(),db.transactions.length,db.transactions[0].accountId===db.accounts[0].id,
    allowanceEnd('2025-01-01'),allowanceEnd('2025-12-20'),allowanceEnd('2025-02-03','halfmonth')]),
    [1,2000,1,true,'2025-01-31','2026-01-19','2025-02-17']);
});

test('目标存取及转账同时写入，失败重试、撤销单笔和删除目标均守恒',async t=>{
  const p=await fixture(t,old);
  await newPeriod(p);await savePeriod(p);
  await p.click('#addGoalBtn');await p.fill('#goalName','应急存款');await p.fill('#goalTarget','300');await p.click('#saveGoal');await modalClosed(p);
  await p.click('[data-goal-add]');
  await p.fill('#goalAmount','300');await p.selectOption('#goalTo','cash');await p.click('#saveGoalMove');
  assert.match(await p.textContent('#toast'),/不同/);
  await p.selectOption('#goalTo','wx');
  await failNextWrite(p);await p.click('#saveGoalMove');await p.waitForFunction(()=>!writing);
  assert.deepEqual(await balances(p),[3945,150,4095,3,1,0]);
  await p.evaluate(()=>{const b=document.querySelector('#saveGoalMove');b.click();b.click();});
  await modalClosed(p);
  assert.deepEqual(await balances(p),[3645,450,4095,3,2,300]);
  assert.match(await p.textContent('#view'),/本期实际净存 ¥300/);
  await tab(p,'home');
  assert.doesNotMatch(await p.textContent('#view'),/本期实际净存|预留 ¥/);
  await p.click('#homeAccounts');
  await p.click('[data-flow=cash]');
  assert.match(await p.textContent('#modalRoot'),/转出 · 到零钱/);
  await p.click('#modalRoot [data-close]');
  await tab(p,'plan');await p.click('[data-goal-take]');
  await p.click('#__confirmOk');
  assert.deepEqual([await p.inputValue('#goalFrom'),await p.inputValue('#goalTo')],['wx','cash']);
  await p.fill('#goalAmount','301');await p.click('#saveGoalMove');
  assert.match(await p.textContent('#toast'),/不能超过/);
  await p.fill('#goalAmount','55.55');await p.click('#saveGoalMove');await modalClosed(p);
  assert.deepEqual(await balances(p),[3700.55,394.45,4095,3,3,244.45]);
  assert.deepEqual(await p.evaluate(()=>{const s=allowanceStats(currentAllowance());return [s.spent,s.extraIncome,s.netSaved,s.remain];}),[0,0,244.45,1700]);
  await p.locator('[data-goal-log]').first().click();
  assert.match(await p.textContent('#modalRoot'),/零钱 → 现金/);
  await p.click('#goalLogDelBtn');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await balances(p),[3645,450,4095,3,2,300]);
  await p.click('[data-goal-del]');await p.click('#__confirmOk');await modalClosed(p);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.deepEqual(await balances(p),[3645,450,4095,3,2,null]);
  assert.equal(await p.evaluate(()=>allowanceStats(currentAllowance()).netSaved),300);
});


test('微信用银行账户支付只扣一次，按账本记住分类和账户，分类明细修改及删除',async t=>{
  const seed=structuredClone(old);
  seed.accounts[0].name='银行卡';
  seed.accounts[0].type='bank';
  seed.accounts.reverse();
  const p=await fixture(t,seed);
  await p.click('#addBtn');await p.click('#entrySummary');await p.click('[data-cat=shopping]');
  await p.click('[data-acct=cash]');
  await p.selectOption('#channelPick','wechat');
  await keys(p,'16.20');await p.click('[data-k=save]');await stable(p);
  assert.deepEqual(await balances(p),[1928.8,150,2078.8,3,1,null]);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.click('#addBtn');
  assert.deepEqual(await p.evaluate(()=>[formState.categoryId,formState.accountId,formState.channel,formState.date===todayStr(),keypadExpr]),
    ['shopping','cash','wechat',true,'']);
  await p.click('#entrySummary');await p.click('[data-cat=food]');await p.click('#draftActions');await p.click('#discard');
  await p.click('#addBtn');
  assert.equal(await p.getAttribute('[data-cat=shopping]','aria-pressed'),'true');
  await p.click('#draftActions');await p.click('#discard');
  await tab(p,'stats');await p.click('[data-stat-cat=shopping]');
  assert.match(await p.textContent('.stat-detail'),/银行卡/);
  await p.click('.stat-detail [data-tx]');await p.click('#editTxBtn');
  await p.click('[data-cat=food]');await p.click('[data-k=clear]');await keys(p,'12');await p.click('[data-k=save]');await stable(p);
  assert.equal(await p.locator('[data-stat-cat=shopping]').count(),0);
  assert.match(await p.textContent('[data-stat-cat=food]'),/12\.00/);
  assert.deepEqual(await balances(p),[1933,150,2083,3,1,null]);
  await p.click('[data-stat-cat=food]');await p.click('.stat-detail [data-tx]');
  await p.click('#delTxBtn');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await balances(p),[1945,150,2095,2,1,null]);
  assert.equal(await p.locator('[data-stat-cat=food]').count(),0);
  await p.evaluate(async()=>{db.currentLedger='second';await save();render();});
  await p.click('#addBtn');
  assert.deepEqual(await p.evaluate(()=>[formState.categoryId,formState.accountId,formState.channel]),['food',null,'']);
});

test('停用账户保留原账和旧账编辑入口，新记账隐藏，重新启用和删除空账户',async t=>{
  const seed=structuredClone(old);
  seed.accounts.push({id:'unused',name:'未使用',init:0,ledgerId,type:'other'});
  const p=await fixture(t,seed);
  await p.click('#homeAccounts');await p.click('[data-goto-accounts]');
  assert.equal(await p.locator('[data-acct-del=cash]').count(),0);
  await p.click('[data-acct-toggle=cash]');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await balances(p),[1945,150,2095,2,1,null]);
  await p.click('[data-acct-del=unused]');await p.click('#__confirmOk');await modalClosed(p);
  assert.equal(await p.evaluate(()=>ledgerAccounts().length),2);
  await p.click('#addBtn');
  assert.equal(await p.locator('[data-acct=cash]').count(),0);
  assert.equal(await p.evaluate(()=>formState.accountId),'wx');
  await p.click('#draftActions');await p.click('#discard');
  await p.click('[data-flow=cash]');await p.click('#modalRoot [data-tx=t]');await p.click('#editTxBtn');
  assert.equal(await p.evaluate(()=>formState.accountId),'cash');
  await p.fill('#noteInput','地铁');await p.click('[data-k=save]');await stable(p);
  assert.equal(await p.evaluate(()=>db.transactions[0].categoryId),'transport');
  await p.click('[data-acct-toggle=cash]');await modalClosed(p);
  assert.equal(await p.evaluate(()=>activeAccounts().length),2);
  await p.click('#addTransferBtn');await p.fill('#trAmount','10.01');await p.click('#saveTransfer');await modalClosed(p);
  assert.deepEqual(await balances(p),[1934.99,160.01,2095,2,2,null]);
});

test('按实际周期均摊节余和超支，零额度、取出抵扣净存、分类预算合并不动原账',async t=>{
  const p=await fixture(t,old,'',{timezoneId:'Asia/Shanghai'});
  const values=await p.evaluate(()=>{
    const today=todayStr(),yesterday=shiftDate(today,-1),tomorrow=shiftDate(today,1);
    const period={id:'plan',ledgerId:db.currentLedger,startDate:yesterday,endDate:tomorrow,amount:330,reserve:30};
    db.allowancePeriods.push(period);
    const simulate=(previous,now,allowance=period)=>{
      db.transactions=[{id:'a',categoryId:'bus',ledgerId:db.currentLedger,type:'expense',date:yesterday,amount:previous},
        {id:'b',categoryId:'transport',ledgerId:db.currentLedger,type:'expense',date:today,amount:now}];
      const stats=allowanceStats(allowance),plan=dailyPlan(allowance,stats,db.transactions,today);
      return [stats.totalDays,stats.byCat.other_e,plan.base,plan.left,plan.over];
    };
    const result=[simulate(40,0),simulate(160,0),simulate(100,125),simulate(0,0,{...period,reserve:330})];
    db.budgets=[{id:'b1',ledgerId:db.currentLedger,categoryId:'bus',amount:37.5},{id:'b2',ledgerId:db.currentLedger,categoryId:'other_e',amount:12.5}];
    const before=JSON.stringify(db);
    const combined=monthlyBudgets(db.currentLedger);
    return [...result,[combined.length,combined[0].categoryId,combined[0].amount,before===JSON.stringify(db)]];
  });
  assert.deepEqual(values,[[3,40,130,130,false],[3,160,70,70,false],[3,225,100,-25,true],[3,0,0,0,false],[1,'other_e',50,true]]);
});


test('旧周期分类合并后预算写入失败可重试，真实收支和原始分类不变',async t=>{
  const data=structuredClone(old);
  data.allowancePeriods=[{id:'a',ledgerId,amount:1000,startDate:'2025-01-01',endDate:'2025-01-31',
    categoryBudgets:[{categoryId:'transport',amount:45},{categoryId:'other_e',amount:15}]}];
  const p=await fixture(t,data);
  await tab(p,'plan');
  await p.click('[data-catbudget=other_e]');
  assert.equal(await p.inputValue('#cbAmt'),'60');
  await p.fill('#cbAmt','100.25');
  await failNextWrite(p);await p.click('#saveCb');await p.waitForFunction(()=>!writing);
  assert.equal(await p.evaluate(()=>currentAllowance().categoryBudgets.length),2);
  await p.click('#saveCb');await modalClosed(p);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.deepEqual(await p.evaluate(()=>[currentAllowance().categoryBudgets,db.transactions[0].categoryId,
    db.transactions.length,totalAssets(),allowanceStats(currentAllowance()).byCat.other_e]),
    [[{categoryId:'other_e',amount:100.25}],'transport',2,2095,5]);
});

test('历史存款无转账时撤销只改目标，撤销新存款同步恢复对应的两个账户',async t=>{
  const data=structuredClone(old);
  data.savingsGoals=[{ledgerId,id:'s',target:1000,name:'储蓄',saved:10,history:[{id:'h',type:'add',amount:10,date:'2025-01-01'}]}];
  const p=await fixture(t,data);
  await tab(p,'plan');
  await p.click('[data-goal-log=h]');await p.click('#goalLogDelBtn');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await balances(p),[1945,150,2095,2,1,0]);
  await p.click('[data-goal-add]');await p.fill('#goalAmount','300');
  await p.click('#saveGoalMove');await modalClosed(p);
  assert.deepEqual(await balances(p),[1645,450,2095,2,2,300]);
  await p.click('[data-goal-log]');await p.click('#goalLogDelBtn');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await balances(p),[1945,150,2095,2,1,0]);
});
