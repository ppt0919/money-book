import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browser,origin,fixture,ledgerId,old,keys,stable,modalClosed,failNextWrite} from './browser.mjs';

function linkedLedger() {
  const seed=structuredClone(old);
  seed.ledgers[0].pendingPayments=[{ledgerId,id:'pending',accountId:'wx',date:'2025-03-01',type:'expense',amount:7}];
  seed.transactions.push({id:'fund',ledgerId,accountId:'cash',categoryId:'other_i',amount:2000,type:'income',date:'2025-03-01'});
  seed.allowancePeriods=[{id:'p',ledgerId,amount:2000,reserve:300,startDate:'2025-03-01',endDate:'2025-03-31',incomeId:'fund'}];
  seed.transfers.push({id:'saving',ledgerId,fromId:'cash',toId:'wx',date:'2025-03-01',amount:300,kind:'saving'});
  seed.savingsGoals=[{id:'save',ledgerId,name:'存款',saved:300,target:1000,
    history:[{id:'detail',date:'2025-03-01',type:'add',amount:300,transferId:'saving'}]}];
  return seed;
}

async function loadFile(p,data){
  await p.evaluate(()=>openSettings('backup'));
  await p.setInputFiles('#importFile',{name:'local.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await p.waitForSelector('#importMergeBtn');
}

test('单账本 JSON 重复编号导入为独立账本，账户、转账、生活费及目标引用完整',async t=>{
  const p=await fixture(t,linkedLedger());
  const data=await p.evaluate(()=>{setAIKey('no-key-in-file');return buildBackup();});
  assert.equal(JSON.stringify(data).includes('no-key-in-file'),false);
  await loadFile(p,data);
  await p.click('#importMergeBtn');await modalClosed(p);
  const check=await p.evaluate(async()=>{
    const previous=JSON.stringify(currentLedgerSlice());
    db.currentLedger=db.ledgers.at(-1).id;
    const [a,b]=ledgerAccounts();
    const period=currentAllowance();
    const [g]=currentLedgerSlice().savingsGoals;
    const transfer=goalTransfer(g.history[0]);
    const values=[
      db.ledgers.length,db.transactions.length,db.transfers.length,
      new Set(db.transactions.map(t=>t.id)).size,new Set(db.accounts.map(t=>t.id)).size,
      accountBalance(a.id),accountBalance(b.id),totalAssets(),
      currentLedger().pendingPayments[0].accountId===b.id,
      currentLedger().pendingPayments[0].ledgerId===db.currentLedger,
      period.incomeId===ledgerTx(db.currentLedger)[1].id,allowanceStats(period).remain,
      transfer.fromId===a.id,transfer.toId===b.id,transfer.id!=='saving'
    ];
    delGoalHistory(g.id,g.history[0].id);
    window.previous=previous;
    return values;
  });
  assert.deepEqual(check,[3,5,4,5,4,3645,450,4095,true,true,true,1700,true,true,true]);
  await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await p.evaluate(()=>[db.transfers.length,totalAssets(),JSON.stringify(currentLedgerSlice(db,'first'))===window.previous]),[3,4095,true]);
  await p.reload();await p.waitForSelector('#app[data-screen]');
  assert.deepEqual(await p.evaluate(()=>[ledgerAccounts().map(a=>accountBalance(a.id)),allowanceStats(currentAllowance()).remain]),[[3945,150],1700]);
});

test('多账本旧 JSON 只覆盖选中来源，恢复前快照失败时保持全部原账和草稿',async t=>{
  const p=await fixture(t,linkedLedger());
  const before=await p.evaluate(()=>{
    localStorage.setItem(draftPrefix(db.currentLedger)+'new','{"amount":"33"}');
    return JSON.stringify(db);
  });
  await loadFile(p,old);
  await p.selectOption('#importLedger','second');
  await p.click('#importReplaceBtn');await failNextWrite(p,'backup:restore:');
  await p.click('#__confirmOk');await modalClosed(p);
  assert.match(await p.textContent('#toast'),/备份失败/);
  assert.equal(await p.evaluate(()=>JSON.stringify(db)),before);
  assert.equal(await p.evaluate(()=>localStorage.getItem(draftPrefix('first')+'new')),'{"amount":"33"}');
  await loadFile(p,old);
  await p.selectOption('#importLedger','second');await p.click('#importReplaceBtn');
  await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await p.evaluate(()=>[db.currentLedger,db.ledgers.length,ledgerTx('first').length,ledgerTx('first')[0].amount,
    ledgerTx('second').length,ledgerTx('second')[0].id,ledgerTx('first')[0].id!=='t2',totalAssets(),localStorage.getItem(draftPrefix('first')+'new')]),
    ['first',2,1,11,1,'t2',true,0,null]);
  const recoverIndex=await p.evaluate(()=>{showHistory();return BookStore.snapshots().findIndex(s=>s.key.startsWith('backup:restore:'));});
  await p.click('[data-snapshot="'+recoverIndex+':0"]');
  await failNextWrite(p,'backup:restore:');
  await p.click('#__confirmOk');await modalClosed(p);
  assert.equal(await p.evaluate(()=>totalAssets()),0);
  const index=await p.evaluate(()=>{showHistory();return BookStore.snapshots().findIndex(s=>s.key.startsWith('backup:restore:'));});
  await p.click('[data-snapshot="'+index+':0"]');await p.click('#__confirmOk');await modalClosed(p);
  assert.deepEqual(await p.evaluate(()=>[db.currentLedger,totalAssets(),db.transfers.length,allowanceStats(currentAllowance()).remain,
    goalTransfer(db.savingsGoals[0].history[0]).amount,ledgerTx('second')[0].amount]),['first',4095,2,1700,300,11]);
});

test('关闭页面前最后一笔跨午夜补存，错过后台日期不伪造快照，空间不足可重试',async t=>{
  const p=await fixture(t,old,'',{timezoneId:'Asia/Shanghai'});
  await p.clock.setFixedTime(new Date('2031-01-31T23:59:59.900+08:00'));
  await p.evaluate(async()=>{
    db.accounts[0].init=2012.34;
    await save();
  });
  await p.clock.setFixedTime(new Date('2031-02-02T07:20:00.000+08:00'));
  await p.reload();await p.waitForSelector('#app[data-screen]');
  await p.evaluate(()=>BookStore.backup());
  const days=await p.evaluate(()=>BookStore.snapshots().filter(x=>x.key.startsWith('backup:day:2031-')).map(s=>[s.key,s.data.accounts[0].init]));
  assert.deepEqual(days,[['backup:day:2031-02-02',2012.34],['backup:day:2031-01-31',2012.34]]);
  await failNextWrite(p,'backup:day:');
  assert.equal(await p.evaluate(()=>BookStore.backup('day',true)),false);
  assert.match(await p.evaluate(()=>BookStore.warning),/备份失败/);
  assert.equal(await p.evaluate(()=>BookStore.backup('day',true)),true);
  assert.equal(await p.evaluate(()=>BookStore.warning),'');
  assert.equal(await p.evaluate(()=>totalAssets()),2107.34);
});

test('浏览器渲染进程中断能续写，提交后遗留的草稿令牌不会重复入账',async t=>{
  const p=await fixture(t,old);
  await p.click('#addBtn');await keys(p,'13.5');await p.click('#entrySummary');await p.fill('#noteInput','午饭');
  const draft=await p.evaluate(()=>localStorage.getItem(entryKey));
  const session=await p.context().newCDPSession(p);
  const crashed=p.waitForEvent('crash');
  session.send('Page.crash').catch(()=>{});
  await crashed;
  const q=await p.context().newPage();
  await q.goto(origin+'/?action=entry');await q.waitForSelector('.addtx-sheet');
  assert.equal(await q.inputValue('#noteInput'),'午饭');
  assert.equal(await q.textContent('#amountShow'),'13.5');
  await q.click('[data-k=save]');await stable(q);
  await q.evaluate(draft=>localStorage.setItem(draftPrefix(db.currentLedger)+'new',draft),draft);
  await q.reload();await q.waitForSelector('#app[data-screen]');await q.click('#addBtn');
  assert.deepEqual(await q.evaluate(()=>[keypadExpr,db.transactions.length,totalAssets()]),['',3,2081.5]);
});


// Chrome 运行真实页面，由内存 SQLite 实现 BookStorage 协议。不会连接手机或打开用户数据库。
test('SQLite 迁移在备份、事务中和提交后被中断，重启能恢复相同的笔数、收支、余额和关联',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  for(const stage of ['backup','insert','verified']){
    const database=new DatabaseSync(':memory:');
    database.exec('CREATE TABLE records(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    const read=()=>Object.fromEntries(database.prepare('SELECT k,v FROM records').all().map(row=>[row.k,row.v]));
    const put=database.prepare('INSERT OR REPLACE INTO records VALUES(?,?)');
    const del=database.prepare('DELETE FROM records WHERE k=?');
    const context=await browser.newContext({viewport:{width:360,height:740}});
    const p=await context.newPage();
    p.setDefaultTimeout(6000);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    let interrupted=false;
    try{
      await p.exposeFunction('sqlRead',()=>({records:read()}));
      await p.exposeFunction('sqlWrite',({values,remove,expected})=>{
        database.exec('BEGIN IMMEDIATE');
        try{
          if(expected!==-1 && expected!==Number(read().rev||0))throw Error('另一窗口已修改账本');
          for(const key of remove)del.run(key);
          for(const [key,value] of Object.entries(values)){
            put.run(key,value);
            if(!interrupted && key===({backup:'legacy',insert:'row:transactions:0',verified:'verified'})[stage]){
              interrupted=true;
              throw Error('模拟中断');
            }
          }
          database.exec('COMMIT');
        }catch(e){
          database.exec('ROLLBACK');
          throw e;
        }
      });
      await p.addInitScript(seed=>{
        localStorage.setItem('update.auto','off');
        if(!localStorage.seed){localStorage.seed='1';localStorage.setItem('moneybook.v1',JSON.stringify(seed));}
        window.NativeBridge={legacyData:()=>'{}',startLegacyRead(){},takeAction:()=>'',syncRecurring(){}};
        window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',Plugins:{
          App:{addListener(){}},Network:{addListener(){}},BookStorage:{
            read:()=>window.sqlRead(),write:request=>window.sqlWrite(request)
          }
        }};
      },linkedLedger());
      await p.goto(origin);
      await p.waitForSelector('#retryBoot');
      assert.equal(interrupted,true);
      assert.equal(await p.evaluate(()=>localStorage.getItem('mb.migrated')),null);
      assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('moneybook.v1')).transactions.length),3);
      assert.equal(!!read().schema,stage==='verified');
      assert.equal(!!read().legacy,stage!=='backup');
      if(stage==='insert')await p.evaluate(()=>localStorage.removeItem('moneybook.v1'));
      await p.click('#retryBoot');await p.waitForSelector('#app[data-screen]');
      assert.equal(read().verified,'1');
      const summary=()=>p.evaluate(()=>{
        const sum=type=>db.transactions.filter(t=>t.type===type).reduce((v,t)=>v+t.amount,0);
        return [BookStore.medium,db.transactions.length,db.transfers.length,sum('income'),sum('expense'),
          totalAssets(),accountBalance('cash'),accountBalance('wx'),db.transactions[0].accountId,
          currentAllowance().incomeId,allowanceStats(currentAllowance()).remain,
          goalTransfer(db.savingsGoals[0].history[0]).toId];
      });
      const reference=['SQLite',3,2,2011,5,4095,3645,450,'cash','fund',1700,'wx'];
      assert.deepEqual(await summary(),reference);
      await p.reload();await p.waitForSelector('#app[data-screen]');
      assert.deepEqual(await summary(),reference);
      assert.equal(Object.keys(read()).filter(k=>k.startsWith('backup:migration:')).length,1);
      assert.deepEqual(errors,[]);
    }finally{
      await context.close();database.close();
    }
  }
});
